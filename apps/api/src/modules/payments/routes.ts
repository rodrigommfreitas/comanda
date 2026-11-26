import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  ApiError,
  CounterPayment,
  CounterPaymentResult,
  CreateRefund,
  FakeDecision,
  Order,
  FakeIntent,
  OrderParams,
  PaymentIntentParams,
  PaymentStart,
  WebhookAck,
  WebhookParams,
} from '@comanda/contract';
import { auditContextOf } from '../../platform/audit.ts';
import { badRequest } from '../../platform/errors.ts';
import { principalOf, type Guards } from '../../platform/identity/index.ts';
import { ORDER_COOKIE } from '../orders/index.ts';
import type { PaymentsService } from './service.ts';

export function paymentRoutes(service: PaymentsService, guards: Guards): FastifyPluginAsyncTypebox {
  return async (app) => {
    /*
     * Duas rotas, e não uma com dois corpos: pagar pelo fornecedor é do CLIENTE (o cookie
     * do pedido) e devolve para onde ir; registar na caixa é da EQUIPA (`payment:record`)
     * e devolve o pedido pago e o troco. Autorização e resposta diferentes.
     */
    app.post(
      '/orders/:id/counter-payments',
      {
        // A permissão é verificada no serviço, na loja DO PEDIDO (o id vem no caminho).
        // Não é `requireUser`: um ecrã de outra loja tem de receber 404, e não 403.
        preHandler: guards.requireAuth,
        schema: {
          tags: ['caixa'],
          security: [{ sessionCookie: [] }],
          summary: 'A caixa regista um pagamento recebido (dinheiro com troco, multibanco, MB Way)',
          params: OrderParams,
          body: CounterPayment,
          response: {
            200: CounterPaymentResult,
            400: ApiError,
            401: ApiError,
            403: ApiError,
            404: ApiError,
            409: ApiError,
            422: ApiError,
          },
        },
      },
      async (request) =>
        service.recordAtCounter(
          request.params.id,
          principalOf(request),
          auditContextOf(request),
          request.body,
        ),
    );

    app.post(
      '/orders/:id/refunds',
      {
        // Como na caixa: a permissão (`order:refund`) verifica-se na loja DO PEDIDO.
        preHandler: guards.requireAuth,
        schema: {
          tags: ['pagamentos'],
          security: [{ sessionCookie: [] }],
          summary: 'Reembolso parcial, com motivo (o total devolvido nunca passa o total)',
          params: OrderParams,
          body: CreateRefund,
          response: {
            200: Order,
            400: ApiError,
            401: ApiError,
            403: ApiError,
            404: ApiError,
            409: ApiError,
            422: ApiError,
          },
        },
      },
      async (request) =>
        service.refund(
          request.params.id,
          principalOf(request),
          auditContextOf(request),
          request.body,
        ),
    );

    app.post(
      '/orders/:id/payments',
      {
        schema: {
          tags: ['pagamentos'],
          summary: 'Começa o pagamento do pedido (só quem o fez)',
          params: OrderParams,
          response: {
            200: PaymentStart,
            400: ApiError,
            403: ApiError,
            404: ApiError,
            409: ApiError,
          },
        },
      },
      async (request) => service.start(request.params.id, request.cookies[ORDER_COOKIE]),
    );

    // O webhook lê o corpo EM BRUTO (Buffer): a assinatura é calculada sobre esses bytes.
    // O parser em bruto fica só neste âmbito encapsulado, não afeta as outras rotas.
    // Tipado como `FastifyPluginAsyncTypebox`: um `async (raw) => …` solto perde os tipos
    // dos params.
    const webhooks: FastifyPluginAsyncTypebox = async (raw) => {
      raw.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
        done(null, body);
      });
      // Um caminho por fornecedor: cada um verifica a assinatura à sua maneira.
      raw.post(
        '/payments/webhooks/:provider',
        {
          schema: {
            tags: ['pagamentos'],
            summary:
              'Webhook do fornecedor (`fake` ou `stripe`), com a assinatura HMAC sobre o corpo em bruto',
            params: WebhookParams,
            response: { 200: WebhookAck, 400: ApiError, 404: ApiError },
          },
        },
        async (request) => {
          if (!Buffer.isBuffer(request.body)) throw badRequest('Corpo em falta');
          // 404 se esse fornecedor não estiver ligado (ex.: `stripe` sem chave).
          await service.handleWebhook(request.params.provider, request.body, request.headers);
          // 200 também para os repetidos e os ignorados: o fornecedor não volta a tentar.
          return { received: true as const };
        },
      );
    };
    await app.register(webhooks);

    // ------------------------------------------------------------ fornecedor simulado
    // Fazem de "página e servidores da Stripe". Públicas, como a página de pagamento real.
    const fakeTags = ['fornecedor simulado'];
    app.get(
      '/fake-provider/intents/:intentId',
      {
        schema: {
          tags: fakeTags,
          params: PaymentIntentParams,
          response: { 200: FakeIntent, 400: ApiError, 404: ApiError },
        },
      },
      async (request) => service.fakeIntent(request.params.intentId),
    );

    app.post(
      '/fake-provider/intents/:intentId/decision',
      {
        schema: {
          tags: fakeTags,
          summary: 'O cliente aceita ou recusa: o fornecedor assina e chama o webhook',
          params: PaymentIntentParams,
          body: FakeDecision,
          response: { 200: FakeIntent, 400: ApiError, 403: ApiError, 404: ApiError, 409: ApiError },
        },
      },
      async (request) => service.simulateDecision(request.params.intentId, request.body.outcome),
    );
  };
}
