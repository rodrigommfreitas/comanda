import type { Order, OrderStatus, Ticket } from '@comanda/contract';
import type { CursorPosition } from '../../platform/cursor.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';

/** The order with what only the server sees (it never leaves through the API). */
export interface OrderRecord extends Order {
  organizationId: string;
  accessTokenHash: string;
  requestHash: string;
  /** The account of whoever ordered (online, with a session). Never leaves through the API. */
  customerUserId?: string;
}

export type NewOrder = Omit<
  OrderRecord,
  | 'id'
  | 'organizationId'
  | 'storeId'
  | 'createdAt'
  | 'paidAt'
  | 'readyAt'
  | 'tickets'
  | 'refundedCents'
  | 'cancelledAt'
  | 'cancelReason'
> & {
  businessDate: string;
  idempotencyKey: string;
  /** Online only (the kiosk and the counter do not ask for an email). */
  customerEmail: string | null;
};

/** What leaves through the API: no hashes or internal data. */
export function toOrder(record: OrderRecord): Order {
  const {
    organizationId: _o,
    accessTokenHash: _a,
    requestHash: _r,
    customerUserId: _c,
    ...order
  } = record;
  return order;
}

export interface OrderRepository {
  /** The next daily number (atomic: `$inc` with upsert). */
  nextSequence(ctx: StoreContext, businessDate: string): Promise<number>;
  /** 'duplicate' when another order with the same Idempotency-Key won the race. */
  create(ctx: StoreContext, order: NewOrder): Promise<OrderRecord | 'duplicate'>;
  findByIdempotencyKey(ctx: StoreContext, key: string): Promise<OrderRecord | null>;
  /**
   * Context exception: the requester only has the id (the guest has no tenant).
   * The service AUTHORIZES afterwards (order token, or a role in the order's store).
   */
  findByIdForAuthorization(id: string): Promise<OrderRecord | null>;
  setAccessTokenHash(ctx: StoreContext, id: string, hash: string): Promise<void>;
  /**
   * Atomic transition: only changes if the order is still `awaiting_payment`.
   * Stores the tickets; without tickets (nothing "made to order") it goes straight to `preparing`.
   */
  markPaid(ctx: StoreContext, id: string, at: Date, tickets: Ticket[]): Promise<OrderRecord | null>;

  /**
   * Kitchen transitions. All of them have the SOURCE state in the filter: they return null if
   * the order or the ticket is no longer in that state (another click won → 409).
   */
  startTicket(
    ctx: StoreContext,
    id: string,
    stationTypeId: string,
    at: Date,
  ): Promise<OrderRecord | null>;
  finishTicket(
    ctx: StoreContext,
    id: string,
    stationTypeId: string,
    at: Date,
  ): Promise<OrderRecord | null>;
  /** Only a ticket done less than `since` ago. */
  undoTicket(
    ctx: StoreContext,
    id: string,
    stationTypeId: string,
    since: Date,
  ): Promise<OrderRecord | null>;
  /** Only if ALL tickets are done. */
  markReady(ctx: StoreContext, id: string, at: Date): Promise<OrderRecord | null>;
  markCollected(ctx: StoreContext, id: string, at: Date): Promise<OrderRecord | null>;

  /**
   * The store's orders in these states, paid since `paidSince`, oldest paid first. The
   * time limit drops forgotten orders from other days out of the queues.
   */
  listByStatus(ctx: StoreContext, statuses: OrderStatus[], paidSince: Date): Promise<OrderRecord[]>;
  /** The orders in progress with a ticket for this station, paid since `paidSince`. */
  listForStation(ctx: StoreContext, stationTypeId: string, paidSince: Date): Promise<OrderRecord[]>;
  /**
   * The volume view: this station's ready-stock units in orders paid since `since` (and
   * those since `recentSince`), per product. Cancelled ones do not count.
   */
  stockVolume(
    ctx: StoreContext,
    stationTypeId: string,
    since: Date,
    recentSince: Date,
  ): Promise<{ productId: string; name: string; recent: number; window: number }[]>;
  /**
   * The store list, newest first, by cursor. Returns up to `limit + 1`, to know whether
   * there is a next page.
   */
  page(
    ctx: StoreContext,
    filter: { status?: OrderStatus | undefined },
    after: CursorPosition | null,
    limit: number,
  ): Promise<OrderRecord[]>;

  /**
   * Cancels, only from these states (the source one in the filter). Returns the order AFTER:
   * it (`paidAt`) is what tells whether there was money to return, not an earlier read,
   * which could already be stale.
   */
  cancel(ctx: StoreContext, id: string, at: Date, reason: string): Promise<OrderRecord | null>;
  /**
   * Adds a refund, only if the order is in one of these states AND the refunded total does
   * not exceed the order total (both conditions in the filter: atomic, even in parallel).
   */
  addRefund(
    ctx: StoreContext,
    id: string,
    amountCents: number,
    statuses: OrderStatus[],
  ): Promise<OrderRecord | null>;
  /** The counter's "awaiting payment" queue: counter orders and kiosk "pay at the counter" ones. */
  listAwaitingAtCounter(ctx: StoreContext): Promise<OrderRecord[]>;

  /**
   * Context exception: it is a SYSTEM task (the worker), with no principal, that sweeps
   * every store. Expires ONE unpaid order whose deadline has passed and returns it (with its
   * tenant), or null if there are no more. The source state is in the filter: two worker
   * copies never expire the same order twice.
   */
  expireOneDue(now: Date): Promise<OrderRecord | null>;

  /**
   * Tenant context exception: the "owner" of this data is the PERSON, across every chain
   * where they ordered. The filter is the account, which comes from the session (like `/me/sessions`).
   * By cursor, newest first; returns up to `limit + 1`.
   */
  pageForCustomer(
    userId: string,
    after: CursorPosition | null,
    limit: number,
  ): Promise<OrderRecord[]>;
  /**
   * Account deletion: the orders stay (the store accounts and the reports need them),
   * but without the account, the name and the email. Returns how many it changed.
   */
  forgetCustomer(userId: string): Promise<number>;
  /**
   * GDPR (system task, no tenant): orders WITHOUT an account created before `before`
   * lose the name and email. Idempotent: two worker copies do not step on each other.
   */
  anonymizeGuestsBefore(before: Date): Promise<number>;
}
