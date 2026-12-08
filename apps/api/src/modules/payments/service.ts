import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type {
  CounterPayment,
  CounterPaymentResult,
  CreateRefund,
  FakeIntent,
  Order,
  OrderStatus,
  PaymentStart,
} from '@comanda/contract';
import { systemAuditContext, type AuditContext, type AuditRecorder } from '../../platform/audit.ts';
import { isDuplicateKeyError } from '../../platform/db/errors.ts';
import { inTransaction } from '../../platform/db/mongo.ts';
import { conflict, forbidden, notFound, unprocessable } from '../../platform/errors.ts';
import type { Principal } from '../../platform/identity/index.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import type { OrdersService } from '../orders/index.ts';
import type { FakePaymentProvider } from './fake-provider.ts';
import type { PaymentProvider } from './provider.ts';
import type { PaymentRepository, RefundVia } from './repository.ts';

/** Where a refund is possible without cancelling: paid, preparing, ready or already collected. */
const REFUNDABLE: OrderStatus[] = ['paid', 'preparing', 'ready', 'collected'];

export interface PaymentsDeps {
  payments: PaymentRepository;
  /** The ONLINE order provider: Stripe (if configured) or the simulator. */
  online: PaymentProvider;
  /**
   * The simulator: the kiosk "pay here" terminal (Stripe Checkout is a page, not a card
   * terminal), and online when there is no Stripe. It also plays the "provider servers"
   * in this app (the simulated payment page).
   */
  simulator: FakePaymentProvider;
  orders: OrdersService;
  /** Counter payments, cancellations and refunds are audited. */
  audit: AuditRecorder;
  log: (message: string, data: object) => void;
  now?: () => Date;
}

export type WebhookOutcome = 'paid' | 'failed' | 'refunded' | 'duplicate' | 'ignored';

export function createPaymentsService(deps: PaymentsDeps) {
  const { payments, online, simulator, orders } = deps;
  const now = deps.now ?? (() => new Date());

  /** The provider by the name stored on the intent (to refund the same way). */
  function providerNamed(name: string): PaymentProvider | null {
    if (name === online.name) return online;
    if (name === simulator.name) return simulator;
    return null;
  }

  /** A refund decided in the transaction, to send to the provider after the commit. */
  type PlannedRefund = {
    id: string;
    via: RefundVia;
    intent: { id: string; provider: string; providerRef: string | null } | null;
    amountCents: number;
    currency: string;
  };

  /**
   * Inside a transaction: adds the refund to the order (with the atomic limit in the filter)
   * and records it, the same way the order was paid.
   */
  async function refundWithin(
    ctx: StoreContext,
    order: { id: string; currency: string },
    amountCents: number,
    statuses: OrderStatus[],
    reason: string,
    who: AuditContext,
  ): Promise<{ order: Order; planned: PlannedRefund }> {
    // One after the other, NEVER with Promise.all: inside a transaction, two operations
    // in parallel on the same session both try to start the transaction (MongoDB
    // refuses: "Only servers in a sharded cluster can start a new transaction…").
    const intent = await payments.findSucceededIntent(ctx, order.id);
    const counter = intent ? null : await payments.findCounterPayment(ctx, order.id);
    // Online or kiosk terminal → provider; counter → returned by the same method.
    const via: RefundVia | null = intent ? 'provider' : (counter?.method ?? null);
    if (!via) throw conflict('Não há pagamento registado para este pedido');

    const updated = await orders.addRefund(ctx, order.id, amountCents, statuses);
    // Another refund (or a status change) won the race: nothing is recorded.
    if (!updated) throw unprocessable('O valor passa o que ainda falta devolver');
    const id = randomUUID();
    await payments.recordRefund(ctx, {
      id,
      orderId: order.id,
      amountCents,
      currency: order.currency,
      via,
      intentId: intent?.id ?? null,
      reason,
      decidedBy: who.actor.id,
      at: now(),
    });
    return {
      order: updated,
      planned: {
        id,
        via,
        intent: intent
          ? { id: intent.id, provider: intent.provider, providerRef: intent.providerRef }
          : null,
        amountCents,
        currency: order.currency,
      },
    };
  }

  /** The external call, always AFTER the commit (an abort would not undo it). */
  async function sendToProvider(planned: PlannedRefund): Promise<void> {
    if (planned.via !== 'provider' || planned.intent === null) return;
    const provider = providerNamed(planned.intent.provider);
    if (!provider) throw new Error(`Fornecedor desconhecido: ${planned.intent.provider}`);
    await provider.refund({
      intentId: planned.intent.id,
      providerRef: planned.intent.providerRef,
      amountCents: planned.amountCents,
      currency: planned.currency,
      // OUR refund id: repeating the call never refunds twice.
      idempotencyKey: `refund-${planned.id}`,
    });
  }

  /**
   * The webhook: the ONLY way an online payment marks an order as paid.
   * The browser never does it (coming back with `?success=1` changes nothing).
   */
  async function handleWebhook(
    provider: PaymentProvider,
    rawBody: Buffer,
    headers: IncomingHttpHeaders,
  ): Promise<WebhookOutcome> {
    const event = provider.verifyWebhook(rawBody, headers);
    // Valid signature, but an event type that does not interest us.
    if (!event) return 'ignored';
    // Fast path for the common case of a repeated webhook.
    if (await payments.hasEvent(event.id)) return 'duplicate';

    const intent = await payments.findIntentById(event.intentId);
    // Unknown, or from ANOTHER provider: an event only counts for its own intents.
    if (!intent || intent.provider !== provider.name) {
      deps.log('webhook de uma intenção desconhecida', {
        eventId: event.id,
        intentId: event.intentId,
        provider: provider.name,
      });
      return 'ignored';
    }
    const ctx = { organizationId: intent.organizationId, storeId: intent.storeId };

    let paidOrder: Order | null = null;
    let outcome: WebhookOutcome;
    try {
      // All or nothing: the event record, the intent status and the paid order.
      outcome = await inTransaction(async () => {
        paidOrder = null;
        await payments.recordEvent(provider.name, event);
        if (event.type === 'failed') {
          await payments.setIntentStatus(ctx, intent.id, 'failed');
          return 'failed';
        }
        // The amount and currency must match what the server computed.
        if (event.amountCents !== intent.amountCents || event.currency !== intent.currency) {
          deps.log('montante do webhook não bate certo', {
            eventId: event.id,
            intentId: intent.id,
          });
          await payments.setIntentStatus(ctx, intent.id, 'failed');
          return 'failed';
        }
        await payments.setIntentStatus(ctx, intent.id, 'succeeded', event.providerRef);
        paidOrder = await orders.markPaid(ctx, intent.orderId, now());
        if (!paidOrder) {
          // The order was no longer awaiting payment (it expired, or was paid at the counter):
          // the money goes back to the customer. Recorded on the intent, in the same transaction.
          deps.log('pagamento de um pedido que já não estava por pagar: a reembolsar', {
            orderId: intent.orderId,
          });
          await payments.setIntentStatus(ctx, intent.id, 'refunded', event.providerRef);
          // The system made the decision: it is audited as such.
          await deps.audit(ctx, systemAuditContext('payments.webhook', event.id), {
            action: 'order.refund',
            target: { type: 'order', id: intent.orderId, label: intent.orderNumber },
            reason: 'Pagamento recebido depois de o pedido deixar de estar por pagar',
            after: { amountCents: intent.amountCents, via: 'provider', intentId: intent.id },
          });
          return 'refunded';
        }
        return 'paid';
      });
    } catch (error) {
      // Another identical webhook won the race inside its own transaction.
      if (isDuplicateKeyError(error)) return 'duplicate';
      throw error;
    }

    // Real-time events go out AFTER the commit: never announce what was not kept.
    const order: Order | null = paidOrder;
    if (order) await orders.announce(order);
    // The provider call also stays OUTSIDE the transaction: it is an external call that
    // an abort does not undo. If it fails, the error makes the webhook response a 500, and
    // the provider delivers it again (Stripe retries for 3 days). The idempotency key
    // prevents the second attempt from refunding twice.
    if (outcome === 'refunded') {
      await provider.refund({
        intentId: intent.id,
        providerRef: event.providerRef ?? null,
        amountCents: intent.amountCents,
        currency: intent.currency,
        idempotencyKey: `late-${intent.id}`,
      });
    }
    return outcome;
  }

  return {
    /** A provider's webhook by the name in the path (`/payments/webhooks/<name>`). */
    async handleWebhook(
      name: string,
      rawBody: Buffer,
      headers: IncomingHttpHeaders,
    ): Promise<WebhookOutcome> {
      const provider = providerNamed(name);
      if (!provider) throw notFound();
      return handleWebhook(provider, rawBody, headers);
    },

    /**
     * The counter records a payment received there. It marks the order paid through the SAME
     * path as the webhook (tickets and notices), and stores who recorded it.
     */
    async recordAtCounter(
      orderId: string,
      principal: Principal,
      who: AuditContext,
      input: CounterPayment,
    ): Promise<CounterPaymentResult> {
      // 404 before 403: first, whether the order belongs to a store the requester can access.
      const { ctx, record } = await orders.authorizeStaff(orderId, principal, 'payment:record');
      // No screen has `payment:record`; this only makes clear that whoever records is a person.
      if (principal.kind !== 'user') throw forbidden('Só para pessoas com conta');
      const userId = principal.userId;
      if (record.status !== 'awaiting_payment') throw conflict('O pedido já não está por pagar');
      const tenderedCents = input.method === 'cash' ? input.amountTenderedCents : null;
      const changeCents = tenderedCents === null ? 0 : tenderedCents - record.totalCents;
      if (changeCents < 0) throw unprocessable('O valor entregue não chega para o total');

      const at = now();
      let paid: Order;
      try {
        paid = await inTransaction(async () => {
          // The source state is in the filter: if the order expired meanwhile, or another
          // counter charged it, it is null, and the error aborts the transaction (nothing is recorded).
          const order = await orders.markPaid(ctx, orderId, at);
          if (!order) throw conflict('O pedido já não está por pagar');
          await payments.recordCounterPayment(ctx, {
            id: randomUUID(),
            orderId,
            method: input.method,
            amountCents: record.totalCents,
            tenderedCents,
            changeCents,
            currency: record.currency,
            recordedBy: userId,
            recordedAt: at,
          });
          await deps.audit(ctx, who, {
            action: 'payment.counter',
            target: { type: 'order', id: orderId, label: record.number },
            after: {
              method: input.method,
              amountCents: record.totalCents,
              tenderedCents,
              changeCents,
            },
          });
          return order;
        });
      } catch (error) {
        if (isDuplicateKeyError(error)) throw conflict('O pedido já não está por pagar');
        throw error;
      }
      await orders.announce(paid);
      return { order: paid, changeCents };
    },

    /**
     * The manager cancels an order (with a reason). If it was already paid, it returns what
     * had not been returned yet. All in one transaction: the cancelled order, the refund and
     * the audit entry; the provider call comes AFTER the commit.
     */
    async cancel(
      orderId: string,
      principal: Principal,
      who: AuditContext,
      reason: string,
    ): Promise<Order> {
      const { ctx } = await orders.authorizeStaff(orderId, principal, 'order:refund');
      const at = now();
      let pending: PlannedRefund | null = null;
      const cancelled = await inTransaction(async () => {
        pending = null;
        const order = await orders.cancel(ctx, orderId, at, reason);
        if (!order) {
          throw conflict('Este pedido já não se pode anular (entregue, expirado ou já anulado)');
        }
        // The order's `paidAt` AFTER the cancellation: if a payment came in just before,
        // it is seen here (a read made earlier could say "unpaid").
        const remaining = order.totalCents - order.refundedCents;
        let result = order;
        if (order.paidAt !== undefined && remaining > 0) {
          ({ order: result, planned: pending } = await refundWithin(
            ctx,
            order,
            remaining,
            ['cancelled'],
            reason,
            who,
          ));
        }
        await deps.audit(ctx, who, {
          action: 'order.cancel',
          target: { type: 'order', id: order.id, label: order.number },
          reason,
          before: { status: order.timeline.at(-2)?.status ?? null },
          after: { status: 'cancelled', refundedCents: result.refundedCents },
        });
        return result;
      });
      const planned: PlannedRefund | null = pending;
      if (planned) await sendToProvider(planned);
      // The kitchen, assembly, counter and status board drop it at once.
      await orders.announce(cancelled);
      return cancelled;
    },

    /** A partial refund (e.g. an item was missing), without cancelling the order. */
    async refund(
      orderId: string,
      principal: Principal,
      who: AuditContext,
      input: CreateRefund,
    ): Promise<Order> {
      const { ctx, record } = await orders.authorizeStaff(orderId, principal, 'order:refund');
      if (!REFUNDABLE.includes(record.status)) {
        throw conflict('Só se reembolsa um pedido pago (ou já entregue)');
      }
      if (input.amountCents > record.totalCents - record.refundedCents) {
        throw unprocessable('O valor passa o que ainda falta devolver');
      }
      const { order, planned } = await inTransaction(async () => {
        const done = await refundWithin(
          ctx,
          record,
          input.amountCents,
          REFUNDABLE,
          input.reason,
          who,
        );
        await deps.audit(ctx, who, {
          action: 'order.refund',
          target: { type: 'order', id: orderId, label: record.number },
          reason: input.reason,
          before: { refundedCents: record.refundedCents },
          after: {
            refundedCents: done.order.refundedCents,
            amountCents: input.amountCents,
            via: done.planned.via,
          },
        });
        return done;
      });
      await sendToProvider(planned);
      return order;
    },

    /** The customer wants to pay THEIR order (the order cookie proves it). */
    async start(orderId: string, token: string | undefined): Promise<PaymentStart> {
      const order = await orders.authorizeGuest(orderId, token);
      if (order.status !== 'awaiting_payment') throw conflict('O pedido já não está por pagar');
      const ctx = { organizationId: order.organizationId, storeId: order.storeId };

      // Online pays at Stripe (if any); the kiosk, at the terminal (the simulator).
      const provider = order.channel === 'online' ? online : simulator;
      const existing = await payments.findPendingForOrder(ctx, order.id);
      const pending =
        existing && existing.provider === provider.name
          ? existing
          : await payments.createIntent(ctx, {
              id: randomUUID(),
              orderId: order.id,
              orderNumber: order.number,
              provider: provider.name,
              amountCents: order.totalCents,
              currency: order.currency,
              status: 'pending',
            });
      const { redirectUrl } = await provider.createIntent({
        intentId: pending.id,
        orderId: order.id,
        orderNumber: order.number,
        amountCents: pending.amountCents,
        currency: pending.currency,
        createdAt: pending.createdAt,
      });
      return { intentId: pending.id, redirectUrl };
    },

    // -------------------------------------------------------------- fornecedor simulado

    async fakeIntent(intentId: string): Promise<FakeIntent> {
      const intent = await payments.findIntentById(intentId);
      // Only simulator intents: otherwise, the simulated page could "approve" a Stripe
      // payment with no money at all.
      if (!intent || intent.provider !== simulator.name) throw notFound();
      return {
        intentId: intent.id,
        amountCents: intent.amountCents,
        currency: intent.currency,
        description: `Pedido ${intent.orderNumber}`,
        status: intent.status,
        returnUrl: `/o/${intent.orderId}`,
      };
    },

    /**
     * The "provider" decides (the customer approved or declined on the simulated page), signs
     * the event and delivers it to the SAME `handleWebhook` the webhook route uses.
     */
    async simulateDecision(intentId: string, outcome: 'approve' | 'decline'): Promise<FakeIntent> {
      const intent = await payments.findIntentById(intentId);
      if (!intent || intent.provider !== simulator.name) throw notFound();
      if (intent.status !== 'pending') throw conflict('Este pagamento já foi decidido');
      const signed = simulator.signEvent({
        type: outcome === 'approve' ? 'payment.succeeded' : 'payment.failed',
        intentId: intent.id,
        amountCents: intent.amountCents,
        currency: intent.currency,
      });
      await handleWebhook(simulator, Buffer.from(signed.body), signed.headers);
      return this.fakeIntent(intentId);
    },
  };
}

export type PaymentsService = ReturnType<typeof createPaymentsService>;
