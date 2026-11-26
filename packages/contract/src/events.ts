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

/**
 * Um ticket mudou numa posição (novo, começado, feito, desfeito, ou o pedido saiu).
 * É um AVISO: o ecrã volta a ler a fila por REST, que é a fonte da verdade.
 */
export const TicketChangedEvent = Type.Object({
  type: Type.Literal('ticket.changed'),
  payload: Type.Object({ orderId: Uuid, stationTypeId: Uuid }),
});
export type TicketChangedEvent = Type.Static<typeof TicketChangedEvent>;

/**
 * Mudou o que uma posição de stock pronto vendeu (um pedido pago, ou anulado, com itens
 * dela): a vista de volume volta a ler os números. Também é só um aviso.
 */
export const VolumeChangedEvent = Type.Object({
  type: Type.Literal('volume.changed'),
  payload: Type.Object({ stationTypeId: Uuid }),
});
export type VolumeChangedEvent = Type.Static<typeof VolumeChangedEvent>;

/** Um pedido mudou (para a montagem e a caixa, que voltam a ler a sua fila). */
export const OrderChangedEvent = Type.Object({
  type: Type.Literal('order.changed'),
  payload: Type.Object({ orderId: Uuid, status: OrderStatus }),
});
export type OrderChangedEvent = Type.Static<typeof OrderChangedEvent>;

/** Para o ecrã de estado: só o número e o estado. Nunca nomes (é um ecrã público). */
export const BoardUpdateEvent = Type.Object({
  type: Type.Literal('board.update'),
  payload: Type.Object({
    orderId: Uuid,
    number: Type.String(),
    status: Type.Union([Type.Literal('preparing'), Type.Literal('ready'), Type.Literal('gone')]),
  }),
});
export type BoardUpdateEvent = Type.Static<typeof BoardUpdateEvent>;

/** Para o cliente que acompanha o SEU pedido (canal `order:<id>`). */
export const OrderStatusEvent = Type.Object({
  type: Type.Literal('order.status'),
  payload: Type.Object({ orderId: Uuid, status: OrderStatus }),
});
export type OrderStatusEvent = Type.Static<typeof OrderStatusEvent>;

/**
 * Um produto esgotou ou voltou, ou foi desativado ou ativado nesta loja (canal
 * `menu:<loja>`): o menu e o quiosque voltam a lê-lo.
 */
export const ProductAvailabilityEvent = Type.Object({
  type: Type.Literal('product.availability'),
  payload: Type.Object({ productId: Uuid, soldOut: Type.Boolean(), enabled: Type.Boolean() }),
});
export type ProductAvailabilityEvent = Type.Static<typeof ProductAvailabilityEvent>;

/** O gerente aprovou o código deste ecrã (canal `pairing:<id>`): agora pode reclamar. */
export const PairingApprovedEvent = Type.Object({
  type: Type.Literal('pairing.approved'),
  payload: Type.Object({}),
});
export type PairingApprovedEvent = Type.Static<typeof PairingApprovedEvent>;

/**
 * Ao religar com `Last-Event-ID`, o intervalo pedido já não está guardado (mais de 24 h,
 * ou um id que o servidor não conhece): o ecrã tem de voltar a ler o estado por REST.
 */
export const ResyncEvent = Type.Object({
  type: Type.Literal('resync'),
  payload: Type.Object({}),
});
export type ResyncEvent = Type.Static<typeof ResyncEvent>;

/** Tudo o que pode chegar por uma ligação SSE. O cliente valida contra esta união. */
export const StreamEvent = Type.Union([
  MenuPublishedEvent,
  TicketChangedEvent,
  VolumeChangedEvent,
  OrderChangedEvent,
  BoardUpdateEvent,
  OrderStatusEvent,
  ProductAvailabilityEvent,
  PairingApprovedEvent,
  ResyncEvent,
]);
export type StreamEvent = Type.Static<typeof StreamEvent>;
