import type { EventBus } from '../../platform/eventbus/index.ts';
import type { AccessResolver } from '../../platform/identity/index.ts';
import type { PricedMenu } from '../catalog/index.ts';
import { MongoOrderRepository } from './repository.mongo.ts';
import { ORDER_COOKIE, orderRoutes } from './routes.ts';
import { createOrdersService } from './service.ts';

/** API pública do módulo `orders`: criação, preços, numeração e estados do pedido. */
export function createOrdersModule(deps: {
  pricedMenu(storeId: string): Promise<PricedMenu | null>;
  access: AccessResolver;
  bus: EventBus;
}) {
  const service = createOrdersService({ orders: new MongoOrderRepository(), ...deps });
  return { service, routes: orderRoutes };
}

export type OrdersModule = ReturnType<typeof createOrdersModule>;
export type { OrdersService } from './service.ts';
export { ORDER_COOKIE };
