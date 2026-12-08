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
     * Two routes, not one with two bodies: paying through the provider belongs to the
     * CUSTOMER (the order cookie) and returns where to go; recording at the counter belongs to
     * the STAFF (`payment:record`) and returns the paid order and the change. Different authorization and response.
     */
    app.post(
      '/orders/:id/counter-payments',
      {
        // The permission is checked in the service, in the order's OWN store (the id is in the path).
        // Not `requireUser`: a screen from another store must get 404, not 403.
        preHandler: guards.requireAuth,
        schema: {
          tags: ['caixa'],
          security: [{ sessionCookie: [] }],
          summary: 'The counter records a received payment (cash with change, card, MB Way)',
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
        // As at the counter: the permission (`order:refund`) is checked in the order's OWN store.
        preHandler: guards.requireAuth,
        schema: {
          tags: ['pagamentos'],
          security: [{ sessionCookie: [] }],
          summary: 'Partial refund, with a reason (the refunded total never exceeds the total)',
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
          summary: 'Starts paying the order (only whoever placed it)',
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

    // The webhook reads the RAW body (Buffer): the signature is computed over those bytes.
    // The raw parser stays in this encapsulated scope only, and does not affect other routes.
    // Typed as `FastifyPluginAsyncTypebox`: a loose `async (raw) => …` loses the params
    // types.
    const webhooks: FastifyPluginAsyncTypebox = async (raw) => {
      raw.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
        done(null, body);
      });
      // One path per provider: each verifies the signature its own way.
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
          // 404 if that provider is not enabled (e.g. `stripe` without a key).
          await service.handleWebhook(request.params.provider, request.body, request.headers);
          // 200 for repeated and ignored ones too: the provider does not retry.
          return { received: true as const };
        },
      );
    };
    await app.register(webhooks);

    // ------------------------------------------------------------ simulated provider
    // They play "Stripe's page and servers". Public, like the real payment page.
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
          summary: 'The customer approves or declines: the provider signs and calls the webhook',
          params: PaymentIntentParams,
          body: FakeDecision,
          response: { 200: FakeIntent, 400: ApiError, 403: ApiError, 404: ApiError, 409: ApiError },
        },
      },
      async (request) => service.simulateDecision(request.params.intentId, request.body.outcome),
    );
  };
}
