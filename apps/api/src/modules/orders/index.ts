import type { EventBus } from '../../platform/eventbus/index.ts';
import type { AccessResolver } from '../../platform/identity/index.ts';
import type { PricedMenu } from '../catalog/index.ts';
import { createOrderJobs } from './jobs.ts';
import { MongoOrderRepository } from './repository.mongo.ts';
import { ORDER_COOKIE, orderRoutes } from './routes.ts';
import { MongoSalesRepository } from './sales.mongo.ts';
import { createOrdersService, type OrdersDeps } from './service.ts';

/** API pública do módulo `orders`: criação, preços, numeração e estados do pedido. */
export function createOrdersModule(deps: {
  pricedMenu(storeId: string): Promise<PricedMenu | null>;
  access: AccessResolver;
  bus: EventBus;
  storeCard: OrdersDeps['storeCard'];
}) {
  const service = createOrdersService({ orders: new MongoOrderRepository(), ...deps });
  // Os factos dos relatórios (a coleção é deste módulo; o `reporting` só os formata).
  const sales = new MongoSalesRepository();
  return { service, routes: orderRoutes, sales };
}

export type OrdersModule = ReturnType<typeof createOrdersModule>;

/** As tarefas do worker (expirar os pedidos por pagar). */
export function createOrdersJobs(deps: { bus: EventBus; now?: () => Date }) {
  return createOrderJobs({ orders: new MongoOrderRepository(), ...deps });
}
export type { OrderJobs } from './jobs.ts';
export { PAYMENT_WINDOW_MS, type OrdersService } from './service.ts';
export type { SalesFacts, SalesFilter, SalesRepository } from './sales.ts';
export { ORDER_COOKIE };
