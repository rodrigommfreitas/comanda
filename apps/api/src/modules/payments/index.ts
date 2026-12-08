import type { AuditRecorder } from '../../platform/audit.ts';
import type { OrdersService } from '../orders/index.ts';
import { FakePaymentProvider } from './fake-provider.ts';
import { MongoPaymentRepository } from './repository.mongo.ts';
import { paymentRoutes } from './routes.ts';
import { createPaymentsService } from './service.ts';
import { StripePaymentProvider, type StripeApi } from './stripe-provider.ts';

/**
 * Public API of the `payments` module. The online order provider is Stripe when there is
 * `stripe` (the test key in the config); otherwise, the simulator. The kiosk always uses
 * the simulator (it plays the card terminal).
 */
export function createPaymentsModule(deps: {
  orders: OrdersService;
  fakePaymentSecret: string;
  /** Stripe, if configured: the API client and the webhook "signing secret". */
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
