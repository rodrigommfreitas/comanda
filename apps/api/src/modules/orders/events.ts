import type {
  BoardUpdateEvent,
  Order,
  OrderChangedEvent,
  OrderStatusEvent,
  TicketChangedEvent,
  VolumeChangedEvent,
} from '@comanda/contract';
import type { EventBus } from '../../platform/eventbus/index.ts';

/**
 * Notifies the screens that an order changed. Events are minimal NOTICES: each screen
 * reads its state again over REST. Only `realtime` writes to the connections (rule 11).
 *
 * Used by the API (on each transition) and by the worker (expiry): with the `RedisEventBus`,
 * a notice published by the worker reaches the connections open on the API.
 */
export function createAnnouncer(bus: EventBus) {
  return async function announce(
    order: Order,
    stations: string[] = order.tickets.map((t) => t.stationTypeId),
  ): Promise<void> {
    const sid = order.storeId;
    for (const stationTypeId of new Set(stations)) {
      const ticket: TicketChangedEvent = {
        type: 'ticket.changed',
        payload: { orderId: order.id, stationTypeId },
      };
      await bus.publish(`position:${sid}:${stationTypeId}`, ticket);
    }
    // The volume view counts PAID orders: it changes when one comes in (just paid)
    // or leaves (cancelled). Other transitions do not touch the numbers. "Just paid"
    // comes from the timeline, not the status: an order with nothing "made to order" (only fries)
    // goes from `paid` to `preparing` in the same instant, and arrives here already `preparing`.
    const justPaid = order.paidAt !== undefined && order.timeline.at(-1)?.at === order.paidAt;
    if (justPaid || order.status === 'cancelled') {
      const stock = order.items.flatMap((i) =>
        i.productionMode === 'ready_stock' && i.stationTypeId ? [i.stationTypeId] : [],
      );
      for (const stationTypeId of new Set(stock)) {
        const volume: VolumeChangedEvent = { type: 'volume.changed', payload: { stationTypeId } };
        await bus.publish(`position:${sid}:${stationTypeId}`, volume);
      }
    }
    const changed: OrderChangedEvent = {
      type: 'order.changed',
      payload: { orderId: order.id, status: order.status },
    };
    await bus.publish(`assembly:${sid}`, changed);
    await bus.publish(`pos:${sid}`, changed);

    const boardStatus =
      order.status === 'paid' || order.status === 'preparing'
        ? 'preparing'
        : order.status === 'ready'
          ? 'ready'
          : 'gone';
    // The status board is public: only the number and the status, never the customer's name.
    const board: BoardUpdateEvent = {
      type: 'board.update',
      payload: { orderId: order.id, number: order.number, status: boardStatus },
    };
    await bus.publish(`board:${sid}`, board);

    const status: OrderStatusEvent = {
      type: 'order.status',
      payload: { orderId: order.id, status: order.status },
    };
    // With the store in the name, like the other channels: the event log knows which store it is.
    await bus.publish(`order:${sid}:${order.id}`, status);
  };
}

export type Announce = ReturnType<typeof createAnnouncer>;
