import { Type } from 'typebox';
import { Cents, ProductionMode } from './catalog.ts';
import { Uuid } from './common.ts';

/**
 * Life cycle (plan, §5): five main states and two exits.
 * awaiting_payment → paid → preparing → ready → collected; expired and cancelled.
 */
export const OrderStatus = Type.Union([
  Type.Literal('awaiting_payment'),
  Type.Literal('paid'),
  Type.Literal('preparing'),
  Type.Literal('ready'),
  Type.Literal('collected'),
  Type.Literal('expired'),
  Type.Literal('cancelled'),
]);
export type OrderStatus = Type.Static<typeof OrderStatus>;

export const OrderChannel = Type.Union([
  Type.Literal('online'),
  Type.Literal('kiosk'),
  Type.Literal('pos'),
]);
export type OrderChannel = Type.Static<typeof OrderChannel>;

export const Fulfillment = Type.Union([Type.Literal('take_away'), Type.Literal('eat_in')]);
export type Fulfillment = Type.Static<typeof Fulfillment>;

/** The header that makes creation repeatable without duplicates (the kiosk may retry after a failure). */
export const IdempotencyHeaders = Type.Object({
  'idempotency-key': Type.String({ format: 'uuid' }),
});

export const OrderParams = Type.Object({ id: Uuid }, { additionalProperties: false });
export type OrderParams = Type.Static<typeof OrderParams>;

/**
 * The browser sends only ids and quantities: NEVER prices. `expectedTotalCents` is the total
 * the customer saw; if the server computes another one (the menu changed), it answers 409.
 */
export const CreateOrder = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          productId: Uuid,
          optionIds: Type.Array(Uuid, { maxItems: 30, uniqueItems: true }),
          quantity: Type.Integer({ minimum: 1, maximum: 20 }),
          notes: Type.Optional(Type.String({ maxLength: 140 })),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 50 },
    ),
    fulfillment: Fulfillment,
    /**
     * Required online (name and email). At the kiosk and the counter it is optional: the
     * customer is called by number.
     */
    customer: Type.Optional(
      Type.Object(
        {
          name: Type.String({ minLength: 1, maxLength: 60 }),
          email: Type.Optional(Type.String({ format: 'email', maxLength: 254 })),
        },
        { additionalProperties: false },
      ),
    ),
    /** Kiosk only: the customer pays at the counter, and the order enters its queue. */
    payAtCounter: Type.Optional(Type.Boolean()),
    expectedTotalCents: Cents,
  },
  { additionalProperties: false },
);
export type CreateOrder = Type.Static<typeof CreateOrder>;

/** A copy of what was on the menu when ordered: if the price changes tomorrow, the order does not. */
export const OrderItem = Type.Object({
  id: Uuid,
  productId: Uuid,
  name: Type.String(),
  quantity: Type.Integer({ minimum: 1 }),
  unitPriceCents: Cents,
  options: Type.Array(
    Type.Object({ id: Uuid, group: Type.String(), name: Type.String(), priceCents: Cents }),
  ),
  lineTotalCents: Cents,
  notes: Type.Optional(Type.String()),
  productionMode: ProductionMode,
  /**
   * The station: the one that prepares it (made to order, with a ticket), or the one that
   * restocks it (ready stock, no ticket: it counts for the volume view).
   */
  stationTypeId: Type.Optional(Uuid),
});
export type OrderItem = Type.Static<typeof OrderItem>;

export const TicketStatus = Type.Union([
  Type.Literal('queued'),
  Type.Literal('in_progress'),
  Type.Literal('done'),
]);
export type TicketStatus = Type.Static<typeof TicketStatus>;

/** The part of the order that belongs to ONE kitchen station (plan, §5). */
export const Ticket = Type.Object({
  stationTypeId: Uuid,
  status: TicketStatus,
  itemIds: Type.Array(Uuid),
  startedAt: Type.Optional(Type.String({ format: 'date-time' })),
  doneAt: Type.Optional(Type.String({ format: 'date-time' })),
});
export type Ticket = Type.Static<typeof Ticket>;

export const Order = Type.Object({
  id: Uuid,
  storeId: Uuid,
  /** The daily number, e.g. "A-042". */
  number: Type.String(),
  status: OrderStatus,
  channel: OrderChannel,
  fulfillment: Fulfillment,
  items: Type.Array(OrderItem),
  currency: Type.String(),
  totalCents: Cents,
  /** The VAT included in the total. */
  vatCents: Cents,
  /** Empty when the customer gave no name (kiosk, counter). */
  customerName: Type.String(),
  /** A kiosk order paid at the counter. */
  payAtCounter: Type.Boolean(),
  menuVersionId: Uuid,
  createdAt: Type.String({ format: 'date-time' }),
  expiresAt: Type.String({ format: 'date-time' }),
  paidAt: Type.Optional(Type.String({ format: 'date-time' })),
  readyAt: Type.Optional(Type.String({ format: 'date-time' })),
  /** How much has been returned to the customer (partial refunds, or the total on cancel). */
  refundedCents: Cents,
  cancelledAt: Type.Optional(Type.String({ format: 'date-time' })),
  cancelReason: Type.Optional(Type.String()),
  /** One per station with "made to order" items. Empty before payment. */
  tickets: Type.Array(Ticket),
  timeline: Type.Array(
    Type.Object({ status: OrderStatus, at: Type.String({ format: 'date-time' }) }),
  ),
});
export type Order = Type.Static<typeof Order>;

/** The "total changed" 409: the client shows the new total and confirms. */
export const TotalChanged = Type.Object({
  statusCode: Type.Literal(409),
  error: Type.Literal('Conflict'),
  message: Type.String(),
  requestId: Type.String(),
  totalCents: Cents,
});
export type TotalChanged = Type.Static<typeof TotalChanged>;

export const OrderList = Type.Object({ items: Type.Array(Order) });
export type OrderList = Type.Static<typeof OrderList>;

// ------------------------------------------------------------------ cozinha

export const TicketParams = Type.Object(
  { id: Uuid, stationTypeId: Uuid },
  { additionalProperties: false },
);
export type TicketParams = Type.Static<typeof TicketParams>;

/** Advancing a ticket: start, mark done, or undo (up to 60 s after done). */
export const TicketTransition = Type.Object(
  { action: Type.Union([Type.Literal('start'), Type.Literal('done'), Type.Literal('undo')]) },
  { additionalProperties: false },
);
export type TicketTransition = Type.Static<typeof TicketTransition>;

/** The reason for cancelling or refunding: required, and recorded in the audit log. */
export const Reason = Type.String({ minLength: 3, maxLength: 200 });

/**
 * Assembly marks it ready; the counter hands it over; the manager cancels (with a reason).
 * Cancelling an already paid order returns to the customer what had not been returned yet.
 */
export const OrderTransition = Type.Union([
  Type.Object(
    { action: Type.Union([Type.Literal('ready'), Type.Literal('collect')]) },
    { additionalProperties: false },
  ),
  Type.Object({ action: Type.Literal('cancel'), reason: Reason }, { additionalProperties: false }),
]);
export type OrderTransition = Type.Static<typeof OrderTransition>;

export const StationQuery = Type.Object({ station: Uuid }, { additionalProperties: false });

/**
 * The volume view of a ready-stock station (the fries): how many units of each product
 * were ordered recently, to guide the batches (plan, §4.4). Only paid orders, excluding
 * cancelled ones.
 */
export const StationVolume = Type.Object({
  stationTypeId: Uuid,
  /** The short window, in minutes (10): what guides the next batch. */
  recentMinutes: Type.Integer({ minimum: 1 }),
  /** The long window, in minutes (60): to compare with the pace of the last hour. */
  windowMinutes: Type.Integer({ minimum: 1 }),
  items: Type.Array(
    Type.Object({
      productId: Uuid,
      name: Type.String(),
      /** Units in the short window. */
      recent: Type.Integer({ minimum: 0 }),
      /** Units in the long window (includes the short one). */
      window: Type.Integer({ minimum: 0 }),
    }),
  ),
  generatedAt: Type.String({ format: 'date-time' }),
});
export type StationVolume = Type.Static<typeof StationVolume>;

/** The status board: ONLY numbers and states, never names or contents. */
export const BoardEntry = Type.Object({ orderId: Uuid, number: Type.String() });
export const BoardView = Type.Object({
  preparing: Type.Array(BoardEntry),
  ready: Type.Array(BoardEntry),
});
export type BoardView = Type.Static<typeof BoardView>;

// ------------------------------------------------------------------ caixa (POS)

/**
 * Recording a payment received at the counter. For cash, the amount tendered is required
 * (for the change); for card and MB Way, the amount is the order total.
 */
export const CounterPayment = Type.Union([
  Type.Object(
    { method: Type.Literal('cash'), amountTenderedCents: Cents },
    { additionalProperties: false },
  ),
  Type.Object(
    { method: Type.Union([Type.Literal('card'), Type.Literal('mbway')]) },
    { additionalProperties: false },
  ),
]);
export type CounterPayment = Type.Static<typeof CounterPayment>;

export const CounterPaymentResult = Type.Object({
  order: Order,
  /** The change to give the customer (0 for anything but cash). */
  changeCents: Cents,
});
export type CounterPaymentResult = Type.Static<typeof CounterPaymentResult>;

/** The two counter queues. */
export const PosView = Type.Object({
  /** Counter orders and kiosk "pay at the counter" orders, by number. */
  awaitingPayment: Type.Array(Order),
  /** Ready to hand over, oldest first. */
  ready: Type.Array(Order),
});
export type PosView = Type.Static<typeof PosView>;

// ------------------------------------------------------------------ gerente

/** A partial refund (e.g. an item was missing). The refunded total never exceeds the total. */
export const CreateRefund = Type.Object(
  { amountCents: Type.Integer({ minimum: 1 }), reason: Reason },
  { additionalProperties: false },
);
export type CreateRefund = Type.Static<typeof CreateRefund>;

/** The store order list, newest first, by cursor. */
export const OrderListQuery = Type.Object(
  {
    status: Type.Optional(OrderStatus),
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  },
  { additionalProperties: false },
);
export type OrderListQuery = Type.Static<typeof OrderListQuery>;

export const OrderPage = Type.Object({
  items: Type.Array(Order),
  nextCursor: Type.Optional(Type.String()),
});
export type OrderPage = Type.Static<typeof OrderPage>;

/** "My orders": the orders placed with the account, across all chains. */
export const MyOrdersQuery = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
  },
  { additionalProperties: false },
);
export type MyOrdersQuery = Type.Static<typeof MyOrdersQuery>;

/** A history order, with the store and the chain (names and slugs, for "reorder"). */
export const MyOrder = Type.Object({
  order: Order,
  store: Type.Object({ name: Type.String(), slug: Type.String() }),
  organization: Type.Object({ name: Type.String(), slug: Type.String() }),
});
export type MyOrder = Type.Static<typeof MyOrder>;

export const MyOrdersPage = Type.Object({
  items: Type.Array(MyOrder),
  nextCursor: Type.Optional(Type.String()),
});
export type MyOrdersPage = Type.Static<typeof MyOrdersPage>;
