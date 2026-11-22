import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  ApiError,
  FakeDecision,
  FakeIntent,
  OrderParams,
  PaymentIntentParams,
  PaymentStart,
  WebhookAck,
} from '@comanda/contract';
import { badRequest } from '../../platform/errors.ts';
import { ORDER_COOKIE } from '../orders/index.ts';
import type { PaymentsService } from './service.ts';

export function paymentRoutes(service: PaymentsService): FastifyPluginAsyncTypebox {
  return async (app) => {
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
    await app.register(async (raw) => {
      raw.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
        done(null, body);
      });
      raw.post(
        '/payments/webhooks/fake',
        {
          schema: {
            tags: ['pagamentos'],
            summary: 'Webhook do fornecedor (assinatura HMAC sobre o corpo em bruto)',
            response: { 200: WebhookAck, 400: ApiError },
          },
        },
        async (request) => {
          if (!Buffer.isBuffer(request.body)) throw badRequest('Corpo em falta');
          await service.handleWebhook(request.body, request.headers);
          // 200 também para os repetidos: o fornecedor não deve voltar a tentar.
          return { received: true as const };
        },
      );
    });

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
