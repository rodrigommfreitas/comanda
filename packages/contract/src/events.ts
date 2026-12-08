import { Type } from 'typebox';
import { Uuid } from './common.ts';
import { OrderStatus } from './orders.ts';

/**
 * Real-time events (ADR 0001). Each event's shape is declared here, once: the server
 * publishes it on the EventBus and the SSE client receives it with the same type.
 */
export const MenuPublishedEvent = Type.Object({
  type: Type.Literal('menu.published'),
  payload: Type.Object({ versionId: Uuid }),
});
export type MenuPublishedEvent = Type.Static<typeof MenuPublishedEvent>;

/**
 * A ticket changed at a station (new, started, done, undone, or the order left).
 * It is a NOTICE: the screen reads the queue again over REST, which is the source of truth.
 */
export const TicketChangedEvent = Type.Object({
  type: Type.Literal('ticket.changed'),
  payload: Type.Object({ orderId: Uuid, stationTypeId: Uuid }),
});
export type TicketChangedEvent = Type.Static<typeof TicketChangedEvent>;

/**
 * What a ready-stock station sold changed (an order with its items was paid or cancelled):
 * the volume view reads the numbers again. Also just a notice.
 */
export const VolumeChangedEvent = Type.Object({
  type: Type.Literal('volume.changed'),
  payload: Type.Object({ stationTypeId: Uuid }),
});
export type VolumeChangedEvent = Type.Static<typeof VolumeChangedEvent>;

/** An order changed (for assembly and the counter, which read their queue again). */
export const OrderChangedEvent = Type.Object({
  type: Type.Literal('order.changed'),
  payload: Type.Object({ orderId: Uuid, status: OrderStatus }),
});
export type OrderChangedEvent = Type.Static<typeof OrderChangedEvent>;

/** For the status board: only the number and the status. Never names (it is a public screen). */
export const BoardUpdateEvent = Type.Object({
  type: Type.Literal('board.update'),
  payload: Type.Object({
    orderId: Uuid,
    number: Type.String(),
    status: Type.Union([Type.Literal('preparing'), Type.Literal('ready'), Type.Literal('gone')]),
  }),
});
export type BoardUpdateEvent = Type.Static<typeof BoardUpdateEvent>;

/** For the customer following THEIR order (`order:<id>` channel). */
export const OrderStatusEvent = Type.Object({
  type: Type.Literal('order.status'),
  payload: Type.Object({ orderId: Uuid, status: OrderStatus }),
});
export type OrderStatusEvent = Type.Static<typeof OrderStatusEvent>;

/**
 * A product sold out or came back, or was disabled or enabled in this store (`menu:<store>`
 * channel): the menu and the kiosk read it again.
 */
export const ProductAvailabilityEvent = Type.Object({
  type: Type.Literal('product.availability'),
  payload: Type.Object({ productId: Uuid, soldOut: Type.Boolean(), enabled: Type.Boolean() }),
});
export type ProductAvailabilityEvent = Type.Static<typeof ProductAvailabilityEvent>;

/** The manager approved this screen's code (`pairing:<id>` channel): it can now claim. */
export const PairingApprovedEvent = Type.Object({
  type: Type.Literal('pairing.approved'),
  payload: Type.Object({}),
});
export type PairingApprovedEvent = Type.Static<typeof PairingApprovedEvent>;

/**
 * When reconnecting with `Last-Event-ID`, the requested range is no longer stored (over
 * 24 h, or an id the server does not know): the screen must read the state again over REST.
 */
export const ResyncEvent = Type.Object({
  type: Type.Literal('resync'),
  payload: Type.Object({}),
});
export type ResyncEvent = Type.Static<typeof ResyncEvent>;

/** Everything that can arrive through an SSE connection. The client validates against this union. */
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
