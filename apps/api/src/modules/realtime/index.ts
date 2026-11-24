import type { EventBus } from '../../platform/eventbus/index.ts';
import type { AccessResolver } from '../../platform/identity/index.ts';
import type { DevicesService } from '../devices/index.ts';
import type { OrdersService } from '../orders/index.ts';
import { EventLog } from './event-log.ts';
import { RecordingEventBus } from './recording-bus.ts';
import { realtimeRoutes } from './routes.ts';
import { SseHub } from './sse.ts';

/**
 * O bus que os módulos usam: guarda cada evento de uma loja (com o seu número) antes de o
 * publicar, para a retoma com `Last-Event-ID`. A API e o worker envolvem o seu bus com isto.
 */
export function createRecordingBus(inner: EventBus, onError: (error: unknown) => void) {
  return new RecordingEventBus(inner, new EventLog(), onError);
}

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
  onError?: (error: unknown) => void;
}) {
  const hub = new SseHub(deps.bus, new EventLog(), deps.onError);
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
