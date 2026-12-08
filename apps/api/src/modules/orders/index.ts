import type { EventBus } from '../../platform/eventbus/index.ts';
import type { AccessResolver } from '../../platform/identity/index.ts';
import type { PricedMenu } from '../catalog/index.ts';
import { createOrderJobs } from './jobs.ts';
import { MongoOrderRepository } from './repository.mongo.ts';
import { ORDER_COOKIE, orderRoutes } from './routes.ts';
import { MongoSalesRepository } from './sales.mongo.ts';
import { createOrdersService, type OrdersDeps } from './service.ts';

/** Public API of the `orders` module: creation, pricing, numbering and order states. */
export function createOrdersModule(deps: {
  pricedMenu(storeId: string): Promise<PricedMenu | null>;
  access: AccessResolver;
  bus: EventBus;
  storeCard: OrdersDeps['storeCard'];
}) {
  const service = createOrdersService({ orders: new MongoOrderRepository(), ...deps });
  // The report facts (the collection belongs to this module; `reporting` only formats them).
  const sales = new MongoSalesRepository();
  return { service, routes: orderRoutes, sales };
}

export type OrdersModule = ReturnType<typeof createOrdersModule>;

/** The worker jobs (expiring unpaid orders). */
export function createOrdersJobs(deps: { bus: EventBus; now?: () => Date }) {
  return createOrderJobs({ orders: new MongoOrderRepository(), ...deps });
}
export type { OrderJobs } from './jobs.ts';
export { PAYMENT_WINDOW_MS, type OrdersService } from './service.ts';
export type { SalesFacts, SalesFilter, SalesRepository } from './sales.ts';
export { ORDER_COOKIE };
