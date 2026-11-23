import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type {
  CounterPayment,
  CounterPaymentResult,
  FakeIntent,
  Order,
  PaymentStart,
} from '@comanda/contract';
import { isDuplicateKeyError } from '../../platform/db/errors.ts';
import { inTransaction } from '../../platform/db/mongo.ts';
import { conflict, forbidden, notFound, unprocessable } from '../../platform/errors.ts';
import type { Principal } from '../../platform/identity/index.ts';
import type { OrdersService } from '../orders/index.ts';
import type { FakePaymentProvider } from './fake-provider.ts';
import type { PaymentProvider } from './provider.ts';
import type { PaymentRepository } from './repository.ts';

export interface PaymentsDeps {
  payments: PaymentRepository;
  provider: PaymentProvider;
  /** Só existe com o fornecedor simulado: faz de "servidores da Stripe" nesta app. */
  simulator: FakePaymentProvider | undefined;
  orders: OrdersService;
  log: (message: string, data: object) => void;
  now?: () => Date;
}

export type WebhookOutcome = 'paid' | 'failed' | 'refunded' | 'duplicate' | 'ignored';

export function createPaymentsService(deps: PaymentsDeps) {
  const { payments, provider, orders } = deps;
  const now = deps.now ?? (() => new Date());

  /**
   * O webhook: a ÚNICA forma de um pagamento online marcar um pedido como pago.
   * O browser nunca o faz (voltar com `?success=1` não muda nada).
   */
  async function handleWebhook(
    rawBody: Buffer,
    headers: IncomingHttpHeaders,
  ): Promise<WebhookOutcome> {
    const event = provider.verifyWebhook(rawBody, headers);
    // Caminho rápido para o caso comum de um webhook repetido.
    if (await payments.hasEvent(event.id)) return 'duplicate';

    const intent = await payments.findIntentById(event.intentId);
    if (!intent) {
      deps.log('webhook de uma intenção desconhecida', {
        eventId: event.id,
        intentId: event.intentId,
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
        await payments.setIntentStatus(ctx, intent.id, 'succeeded');
        paidOrder = await orders.markPaid(ctx, intent.orderId, now());
        if (!paidOrder) {
          // O pedido já não estava por pagar (expirou, ou foi pago na caixa): o dinheiro
          // volta ao cliente. Fica registado na intenção, na mesma transação.
          deps.log('pagamento de um pedido que já não estava por pagar: a reembolsar', {
            orderId: intent.orderId,
          });
          await payments.setIntentStatus(ctx, intent.id, 'refunded');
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
    // não se desfaz com um abort. (Com um fornecedor real, uma falha aqui seria repetida
    // pelo worker; o simulado não falha.)
    if (outcome === 'refunded') {
      await provider.refund({
        intentId: intent.id,
        amountCents: intent.amountCents,
        currency: intent.currency,
      });
    }
    return outcome;
  }

  return {
    handleWebhook,

    /**
     * A caixa regista um pagamento recebido ao balcão. Marca o pedido pago pelo MESMO
     * caminho do webhook (tickets e avisos), e guarda quem o registou.
     */
    async recordAtCounter(
      orderId: string,
      principal: Principal,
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
          return order;
        });
      } catch (error) {
        if (isDuplicateKeyError(error)) throw conflict('O pedido já não está por pagar');
        throw error;
      }
      await orders.announce(paid);
      return { order: paid, changeCents };
    },

    /** O cliente quer pagar o SEU pedido (o cookie do pedido prova-o). */
    async start(orderId: string, token: string | undefined): Promise<PaymentStart> {
      const order = await orders.authorizeGuest(orderId, token);
      if (order.status !== 'awaiting_payment') throw conflict('O pedido já não está por pagar');
      const ctx = { organizationId: order.organizationId, storeId: order.storeId };

      const pending =
        (await payments.findPendingForOrder(ctx, order.id)) ??
        (await payments.createIntent(ctx, {
          id: randomUUID(),
          orderId: order.id,
          orderNumber: order.number,
          provider: provider.name,
          amountCents: order.totalCents,
          currency: order.currency,
          status: 'pending',
        }));
      const { redirectUrl } = await provider.createIntent({
        intentId: pending.id,
        amountCents: pending.amountCents,
        currency: pending.currency,
      });
      return { intentId: pending.id, redirectUrl };
    },

    // -------------------------------------------------------------- fornecedor simulado

    async fakeIntent(intentId: string): Promise<FakeIntent> {
      const intent = await payments.findIntentById(intentId);
      if (!intent || !deps.simulator) throw notFound();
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
      const simulator = deps.simulator;
      if (!intent || !simulator) throw notFound();
      if (intent.status !== 'pending') throw conflict('Este pagamento já foi decidido');
      const signed = simulator.signEvent({
        type: outcome === 'approve' ? 'payment.succeeded' : 'payment.failed',
        intentId: intent.id,
        amountCents: intent.amountCents,
        currency: intent.currency,
      });
      await handleWebhook(Buffer.from(signed.body), signed.headers);
      return this.fakeIntent(intentId);
    },
  };
}

export type PaymentsService = ReturnType<typeof createPaymentsService>;
