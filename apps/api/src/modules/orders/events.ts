import type {
  BoardUpdateEvent,
  Order,
  OrderChangedEvent,
  OrderStatusEvent,
  TicketChangedEvent,
} from '@comanda/contract';
import type { EventBus } from '../../platform/eventbus/index.ts';

/**
 * Avisa os ecrãs de que um pedido mudou. Os eventos são AVISOS mínimos: cada ecrã volta
 * a ler o seu estado por REST. Só o `realtime` escreve nas ligações (regra 11).
 *
 * Usado pela API (a cada transição) e pelo worker (a expiração): com o `RedisEventBus`,
 * um aviso publicado no worker chega às ligações abertas na API.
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
    // O ecrã de estado é público: só o número e o estado, nunca o nome do cliente.
    const board: BoardUpdateEvent = {
      type: 'board.update',
      payload: { orderId: order.id, number: order.number, status: boardStatus },
    };
    await bus.publish(`board:${sid}`, board);

    const status: OrderStatusEvent = {
      type: 'order.status',
      payload: { orderId: order.id, status: order.status },
    };
    // Com a loja no nome, como os outros canais: o registo de eventos sabe de que loja é.
    await bus.publish(`order:${sid}:${order.id}`, status);
  };
}

export type Announce = ReturnType<typeof createAnnouncer>;
