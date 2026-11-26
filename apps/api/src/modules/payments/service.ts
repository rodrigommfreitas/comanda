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

/** De onde se pode reembolsar sem anular: pago, a preparar, pronto ou já entregue. */
const REFUNDABLE: OrderStatus[] = ['paid', 'preparing', 'ready', 'collected'];

export interface PaymentsDeps {
  payments: PaymentRepository;
  /** O fornecedor do pedido ONLINE: a Stripe (se estiver configurada) ou o simulado. */
  online: PaymentProvider;
  /**
   * O simulado: o terminal "pagar aqui" do quiosque (a Stripe Checkout é uma página, não
   * um terminal de cartões), e o online quando não há Stripe. Faz também de "servidores
   * do fornecedor" nesta app (a página de pagamento simulada).
   */
  simulator: FakePaymentProvider;
  orders: OrdersService;
  /** Pagamentos na caixa, anulações e reembolsos ficam na auditoria. */
  audit: AuditRecorder;
  log: (message: string, data: object) => void;
  now?: () => Date;
}

export type WebhookOutcome = 'paid' | 'failed' | 'refunded' | 'duplicate' | 'ignored';

export function createPaymentsService(deps: PaymentsDeps) {
  const { payments, online, simulator, orders } = deps;
  const now = deps.now ?? (() => new Date());

  /** O fornecedor pelo nome guardado na intenção (para reembolsar pelo mesmo caminho). */
  function providerNamed(name: string): PaymentProvider | null {
    if (name === online.name) return online;
    if (name === simulator.name) return simulator;
    return null;
  }

  /** Um reembolso decidido na transação, a enviar ao fornecedor depois do commit. */
  type PlannedRefund = {
    id: string;
    via: RefundVia;
    intent: { id: string; provider: string; providerRef: string | null } | null;
    amountCents: number;
    currency: string;
  };

  /**
   * Dentro de uma transação: soma o reembolso ao pedido (com o limite atómico no filtro)
   * e regista-o, pelo mesmo caminho por onde o pedido foi pago.
   */
  async function refundWithin(
    ctx: StoreContext,
    order: { id: string; currency: string },
    amountCents: number,
    statuses: OrderStatus[],
    reason: string,
    who: AuditContext,
  ): Promise<{ order: Order; planned: PlannedRefund }> {
    // Uma a seguir à outra, NUNCA com Promise.all: dentro de uma transação, duas
    // operações em paralelo na mesma sessão tentam ambas abrir a transação (o MongoDB
    // recusa: "Only servers in a sharded cluster can start a new transaction…").
    const intent = await payments.findSucceededIntent(ctx, order.id);
    const counter = intent ? null : await payments.findCounterPayment(ctx, order.id);
    // Online ou terminal do quiosque → fornecedor; caixa → devolve-se pelo mesmo método.
    const via: RefundVia | null = intent ? 'provider' : (counter?.method ?? null);
    if (!via) throw conflict('Não há pagamento registado para este pedido');

    const updated = await orders.addRefund(ctx, order.id, amountCents, statuses);
    // Outro reembolso (ou uma mudança de estado) ganhou a corrida: nada fica registado.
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

  /** A chamada externa, sempre DEPOIS do commit (um abort não a desfazia). */
  async function sendToProvider(planned: PlannedRefund): Promise<void> {
    if (planned.via !== 'provider' || planned.intent === null) return;
    const provider = providerNamed(planned.intent.provider);
    if (!provider) throw new Error(`Fornecedor desconhecido: ${planned.intent.provider}`);
    await provider.refund({
      intentId: planned.intent.id,
      providerRef: planned.intent.providerRef,
      amountCents: planned.amountCents,
      currency: planned.currency,
      // O id do NOSSO reembolso: repetir a chamada nunca devolve duas vezes.
      idempotencyKey: `refund-${planned.id}`,
    });
  }

  /**
   * O webhook: a ÚNICA forma de um pagamento online marcar um pedido como pago.
   * O browser nunca o faz (voltar com `?success=1` não muda nada).
   */
  async function handleWebhook(
    provider: PaymentProvider,
    rawBody: Buffer,
    headers: IncomingHttpHeaders,
  ): Promise<WebhookOutcome> {
    const event = provider.verifyWebhook(rawBody, headers);
    // Assinatura válida, mas um tipo de evento que não nos interessa.
    if (!event) return 'ignored';
    // Caminho rápido para o caso comum de um webhook repetido.
    if (await payments.hasEvent(event.id)) return 'duplicate';

    const intent = await payments.findIntentById(event.intentId);
    // Desconhecida, ou de OUTRO fornecedor: um evento só vale para as suas intenções.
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
      // Tudo ou nada: o registo do evento, o estado da intenção e o pedido pago.
      outcome = await inTransaction(async () => {
        paidOrder = null;
        await payments.recordEvent(provider.name, event);
        if (event.type === 'failed') {
          await payments.setIntentStatus(ctx, intent.id, 'failed');
          return 'failed';
        }
        // O montante e a moeda têm de bater certo com o que o servidor calculou.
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
          // O pedido já não estava por pagar (expirou, ou foi pago na caixa): o dinheiro
          // volta ao cliente. Fica registado na intenção, na mesma transação.
          deps.log('pagamento de um pedido que já não estava por pagar: a reembolsar', {
            orderId: intent.orderId,
          });
          await payments.setIntentStatus(ctx, intent.id, 'refunded', event.providerRef);
          // Quem decidiu foi o sistema: fica na auditoria como tal.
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
      // Outro webhook igual ganhou a corrida dentro da sua transação.
      if (isDuplicateKeyError(error)) return 'duplicate';
      throw error;
    }

    // Os eventos de tempo real saem DEPOIS do commit: nunca se anuncia o que não ficou.
    const order: Order | null = paidOrder;
    if (order) await orders.announce(order);
    // A chamada ao fornecedor também fica FORA da transação: é uma chamada externa, que
    // não se desfaz com um abort. Se falhar, o erro faz a resposta do webhook ser 500, e o
    // fornecedor volta a entregá-lo (a Stripe tenta durante 3 dias). A chave de
    // idempotência impede que a segunda tentativa devolva duas vezes.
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
    /** O webhook de um fornecedor pelo nome no caminho (`/payments/webhooks/<nome>`). */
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
     * A caixa regista um pagamento recebido ao balcão. Marca o pedido pago pelo MESMO
     * caminho do webhook (tickets e avisos), e guarda quem o registou.
     */
    async recordAtCounter(
      orderId: string,
      principal: Principal,
      who: AuditContext,
      input: CounterPayment,
    ): Promise<CounterPaymentResult> {
      // 404 antes de 403: primeiro, se o pedido é de uma loja onde quem pede tem acesso.
      const { ctx, record } = await orders.authorizeStaff(orderId, principal, 'payment:record');
      // Nenhum ecrã tem `payment:record`; isto só deixa claro que quem regista é uma pessoa.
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
          // O estado de origem está no filtro: se o pedido expirou entretanto, ou outra
          // caixa o cobrou, é null, e o erro aborta a transação (nada fica registado).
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
     * O gerente anula um pedido (com motivo). Se já estava pago, devolve o que ainda não
     * tinha sido devolvido. Tudo numa transação: o pedido anulado, o reembolso e a
     * auditoria; a chamada ao fornecedor fica para DEPOIS do commit.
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
        // `paidAt` do pedido DEPOIS da anulação: se um pagamento entrou mesmo antes,
        // é visto aqui (uma leitura feita antes podia dizer "por pagar").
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
      // A cozinha, a montagem, a caixa e o ecrã de estado tiram-no já.
      await orders.announce(cancelled);
      return cancelled;
    },

    /** Um reembolso parcial (ex.: faltou um item), sem anular o pedido. */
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

    /** O cliente quer pagar o SEU pedido (o cookie do pedido prova-o). */
    async start(orderId: string, token: string | undefined): Promise<PaymentStart> {
      const order = await orders.authorizeGuest(orderId, token);
      if (order.status !== 'awaiting_payment') throw conflict('O pedido já não está por pagar');
      const ctx = { organizationId: order.organizationId, storeId: order.storeId };

      // O online paga na Stripe (se houver); o quiosque, no terminal (o simulado).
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
      // Só as intenções do simulado: senão, a página simulada podia "aprovar" um
      // pagamento da Stripe sem dinheiro nenhum.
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
     * O "fornecedor" decide (o cliente aceitou ou recusou na página simulada), assina o
     * evento e entrega-o ao MESMO `handleWebhook` que a rota do webhook usa.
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
