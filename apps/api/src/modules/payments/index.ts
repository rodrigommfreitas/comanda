import type { AuditRecorder } from '../../platform/audit.ts';
import type { OrdersService } from '../orders/index.ts';
import { FakePaymentProvider } from './fake-provider.ts';
import { MongoPaymentRepository } from './repository.mongo.ts';
import { paymentRoutes } from './routes.ts';
import { createPaymentsService } from './service.ts';

/**
 * API pública do módulo `payments`. Para usar a Stripe: uma `StripePaymentProvider`
 * que implemente `PaymentProvider`, passada aqui em vez da simulada.
 */
export function createPaymentsModule(deps: {
  orders: OrdersService;
  fakePaymentSecret: string;
  audit: AuditRecorder;
  log: (message: string, data: object) => void;
}) {
  const fake = new FakePaymentProvider(deps.fakePaymentSecret);
  const service = createPaymentsService({
    payments: new MongoPaymentRepository(),
    provider: fake,
    simulator: fake,
    orders: deps.orders,
    audit: deps.audit,
    log: deps.log,
  });
  return { service, provider: fake, routes: paymentRoutes };
}

export type PaymentsModule = ReturnType<typeof createPaymentsModule>;
export type { WebhookOutcome } from './service.ts';
