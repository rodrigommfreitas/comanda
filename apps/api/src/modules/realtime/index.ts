import type { EventBus } from '../../platform/eventbus/index.ts';
import type { AccessResolver } from '../../platform/identity/index.ts';
import type { DevicesService } from '../devices/index.ts';
import type { OrdersService } from '../orders/index.ts';
import { realtimeRoutes } from './routes.ts';
import { SseHub } from './sse.ts';

/**
 * API pública do módulo `realtime`: as ligações SSE. É o único módulo que conhece as
 * ligações; os outros só publicam no EventBus.
 */
export function createRealtimeModule(deps: {
  bus: EventBus;
  access: AccessResolver;
  orders: OrdersService;
  devices: DevicesService;
  storeExists(storeId: string): Promise<boolean>;
}) {
  const hub = new SseHub(deps.bus);
  return {
    hub,
    routes: () =>
      realtimeRoutes({
        hub,
        access: deps.access,
        orders: deps.orders,
        devices: deps.devices,
        storeExists: deps.storeExists,
      }),
  };
}

export type RealtimeModule = ReturnType<typeof createRealtimeModule>;
