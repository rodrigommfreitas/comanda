import type { AuditRecorder } from '../../platform/audit.ts';
import type { OrdersService } from '../orders/index.ts';
import { FakePaymentProvider } from './fake-provider.ts';
import { MongoPaymentRepository } from './repository.mongo.ts';
import { paymentRoutes } from './routes.ts';
import { createPaymentsService } from './service.ts';
import { StripePaymentProvider, type StripeApi } from './stripe-provider.ts';

/**
 * API pública do módulo `payments`. O fornecedor do pedido online é a Stripe quando há
 * `stripe` (a chave de teste na config); senão, o simulado. O quiosque usa sempre o
 * simulado (faz de terminal de cartões).
 */
export function createPaymentsModule(deps: {
  orders: OrdersService;
  fakePaymentSecret: string;
  /** A Stripe, se estiver configurada: o cliente da API e o "signing secret" do webhook. */
  stripe: { api: StripeApi; webhookSecret: string; publicUrl: string } | null;
  audit: AuditRecorder;
  log: (message: string, data: object) => void;
}) {
  const fake = new FakePaymentProvider(deps.fakePaymentSecret);
  const online = deps.stripe ? new StripePaymentProvider(deps.stripe) : fake;
  const service = createPaymentsService({
    payments: new MongoPaymentRepository(),
    online,
    simulator: fake,
    orders: deps.orders,
    audit: deps.audit,
    log: deps.log,
  });
  return { service, provider: fake, online: online.name, routes: paymentRoutes };
}

export type PaymentsModule = ReturnType<typeof createPaymentsModule>;
export type { WebhookOutcome } from './service.ts';
export { stripeApi, type StripeApi } from './stripe-provider.ts';
