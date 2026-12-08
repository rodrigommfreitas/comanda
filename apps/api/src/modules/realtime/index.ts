import type { EventBus } from '../../platform/eventbus/index.ts';
import type { AccessResolver } from '../../platform/identity/index.ts';
import type { DevicesService } from '../devices/index.ts';
import type { OrdersService } from '../orders/index.ts';
import { EventLog } from './event-log.ts';
import { RecordingEventBus } from './recording-bus.ts';
import { realtimeRoutes } from './routes.ts';
import { SseHub } from './sse.ts';

/**
 * The bus the modules use: stores each store event (with its number) before publishing
 * it, for resuming with `Last-Event-ID`. The API and the worker wrap their bus with this.
 */
export function createRecordingBus(inner: EventBus, onError: (error: unknown) => void) {
  return new RecordingEventBus(inner, new EventLog(), onError);
}

/**
 * Public API of the `realtime` module: the SSE connections. It is the only module that knows
 * the connections; the others only publish on the EventBus.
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
