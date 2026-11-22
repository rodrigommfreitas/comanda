import { Type } from 'typebox';
import { Uuid } from './common.ts';
import { OrderStatus } from './orders.ts';

/**
 * Eventos de tempo real (ADR 0001). A forma de cada evento é declarada aqui, uma vez:
 * o servidor publica-a no EventBus e o cliente SSE recebe-a com o mesmo tipo.
 */
export const MenuPublishedEvent = Type.Object({
  type: Type.Literal('menu.published'),
  payload: Type.Object({ versionId: Uuid }),
});
export type MenuPublishedEvent = Type.Static<typeof MenuPublishedEvent>;

/** Para a caixa e a montagem: um pedido foi pago (só o necessário para o encontrar). */
export const OrderPaidEvent = Type.Object({
  type: Type.Literal('order.paid'),
  payload: Type.Object({ orderId: Uuid, number: Type.String() }),
});
export type OrderPaidEvent = Type.Static<typeof OrderPaidEvent>;

/** Para o cliente que acompanha o SEU pedido (canal `order:<id>`). */
export const OrderStatusEvent = Type.Object({
  type: Type.Literal('order.status'),
  payload: Type.Object({ orderId: Uuid, status: OrderStatus }),
});
export type OrderStatusEvent = Type.Static<typeof OrderStatusEvent>;
