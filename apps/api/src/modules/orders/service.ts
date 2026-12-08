import { createHash } from 'node:crypto';
import type {
  BoardView,
  CreateOrder,
  Order,
  OrderChannel,
  MyOrder,
  MyOrdersPage,
  MyOrdersQuery,
  OrderListQuery,
  OrderPage,
  OrderStatus,
  PosView,
  StationVolume,
  TicketTransition,
} from '@comanda/contract';
import {
  badRequest,
  conflict,
  forbidden,
  HttpError,
  notFound,
  unprocessable,
} from '../../platform/errors.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import {
  accessForStore,
  canUseStation,
  generateToken,
  hashToken,
  type AccessResolver,
  type Principal,
} from '../../platform/identity/index.ts';
import type { Permission } from '../../platform/permissions.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import type { PricedMenu } from '../catalog/index.ts';
import { businessDate, formatOrderNumber } from './numbering.ts';
import { includedVat, priceOrder, ticketsFor } from './pricing.ts';
import { decodeCursor, encodeCursor } from '../../platform/cursor.ts';
import { createAnnouncer } from './events.ts';
import { toOrder, type OrderRecord, type OrderRepository } from './repository.ts';

/**
 * How long an order may stay unpaid (plan, §5): 15 minutes online and 10 at the kiosk.
 * At the counter also 10: a recorded and abandoned order does not stay in the queue.
 */
export const PAYMENT_WINDOW_MS: Readonly<Record<OrderChannel, number>> = {
  online: 15 * 60 * 1000,
  kiosk: 10 * 60 * 1000,
  pos: 10 * 60 * 1000,
};
/**
 * The queues (kitchen, assembly, status board, the counter's "ready") only show orders
 * paid in the last 12 hours. In quick service no order waits that long: whatever stayed
 * there would be a forgotten order (from yesterday), which the manager resolves in the store list.
 * A filter by "business day" would hide an order paid at 23:59 and still to be made.
 */
export const QUEUE_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * The volume view (plan, §4.4): what was ordered in the last 10 minutes guides the next
 * batch; the last hour gives the pace to compare against.
 */
export const VOLUME_RECENT_MS = 10 * 60 * 1000;
export const VOLUME_WINDOW_MS = 60 * 60 * 1000;
const PAGE_LIMIT = 30;
const MY_ORDERS_LIMIT = 20;

/** A done ticket can go back for 60 s, to fix a wrong tap. */
export const UNDO_WINDOW_MS = 60 * 1000;

export interface OrdersDeps {
  orders: OrderRepository;
  /** The store's active menu with its price list prices (`catalog` module). */
  pricedMenu(storeId: string): Promise<PricedMenu | null>;
  access: AccessResolver;
  bus: EventBus;
  /** The store and chain name and slug (`tenancy` module), for the history. */
  storeCard(storeId: string): Promise<Pick<MyOrder, 'store' | 'organization'> | null>;
  now?: () => Date;
}

/** Who is viewing an order: the order cookie token and/or a principal (person or screen). */
export interface OrderViewer {
  token: string | undefined;
  principal: Principal | null;
}

/** Compares the body of two requests with the same idempotency key. */
function hashRequest(input: CreateOrder): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export function createOrdersService(deps: OrdersDeps) {
  const { orders, bus } = deps;
  const now = deps.now ?? (() => new Date());

  /** Gives the order a new token and returns it (only the hash stays in the database). */
  async function rotateAccess(ctx: StoreContext, record: OrderRecord) {
    const token = generateToken();
    await orders.setAccessTokenHash(ctx, record.id, hashToken(token));
    return token;
  }

  /**
   * The staff of the order's store, with this permission. No role in the store → 404 (it
   * does not confirm the order exists); a role without the permission → 403.
   */
  async function authorizeStaff(orderId: string, principal: Principal, permission: Permission) {
    const record = await orders.findByIdForAuthorization(orderId);
    if (!record) throw notFound();
    const access = await accessForStore(deps.access, principal, record.storeId);
    if (!access) throw notFound();
    if (!access.permissions.has(permission)) throw forbidden();
    const ctx: StoreContext = { organizationId: record.organizationId, storeId: record.storeId };
    return { ctx, record, access };
  }

  const announce = createAnnouncer(bus);
  /** The start of the queue window. */
  const queueSince = () => new Date(now().getTime() - QUEUE_WINDOW_MS);

  /**
   * Which channel a public order comes from. A kiosk paired with this store → `kiosk`;
   * another device, or a screen from another store, does not create orders (404/403). A person
   * (with or without an account) → `online`: the counter has its own route.
   */
  async function publicChannel(
    storeId: string,
    principal: Principal | null,
  ): Promise<OrderChannel> {
    if (principal?.kind !== 'device') return 'online';
    const access = await accessForStore(deps.access, principal, storeId);
    if (!access) throw notFound();
    if (!access.permissions.has('order:create')) throw forbidden();
    return 'kiosk';
  }

  /** Each channel's rules that the schema alone does not express. */
  function checkChannelRules(channel: OrderChannel, input: CreateOrder) {
    if (channel === 'online' && !input.customer?.email) {
      throw badRequest('O pedido online precisa do nome e do email do cliente');
    }
    if (input.payAtCounter && channel !== 'kiosk') {
      throw badRequest('"Pagar na caixa" só existe no quiosque');
    }
  }

  /**
   * Creates an unpaid order. The prices come from the store's active menu: the browser
   * sends only ids and quantities. It also returns the access token, for the cookie.
   */
  async function place(
    storeId: string,
    input: CreateOrder,
    idempotencyKey: string,
    channel: OrderChannel,
    customerUserId?: string,
  ): Promise<{ order: Order; accessToken: string; replayed: boolean }> {
    const menu = await deps.pricedMenu(storeId);
    if (!menu) throw notFound('Esta loja não existe ou ainda não tem menu');
    const ctx: StoreContext = { organizationId: menu.organizationId, storeId };
    const requestHash = hashRequest(input);

    // Idempotency: the same key returns the same order, instead of creating another.
    const existing = await orders.findByIdempotencyKey(ctx, idempotencyKey);
    if (existing) {
      if (existing.requestHash !== requestHash || existing.channel !== channel) {
        throw unprocessable('Esta Idempotency-Key já foi usada com outro pedido');
      }
      // The first response (with the cookie) may have been lost: a new token is issued.
      return {
        order: toOrder(existing),
        accessToken: await rotateAccess(ctx, existing),
        replayed: true,
      };
    }

    const priced = priceOrder(menu, input.items);
    if (!priced.ok) throw unprocessable('O pedido não respeita o menu', priced.problems);
    if (priced.totalCents !== input.expectedTotalCents) {
      // The menu changed since the customer saw the cart: show the new total.
      throw new HttpError(409, 'Conflict', 'O total mudou: confirme o novo valor', undefined, {
        totalCents: priced.totalCents,
      });
    }

    const at = now();
    const day = businessDate(at, menu.store.timezone);
    const sequence = await orders.nextSequence(ctx, day);
    const accessToken = generateToken();
    const created = await orders.create(ctx, {
      number: formatOrderNumber(menu.store.orderPrefix, sequence),
      businessDate: day,
      status: 'awaiting_payment',
      channel,
      fulfillment: input.fulfillment,
      items: priced.items,
      currency: menu.currency,
      totalCents: priced.totalCents,
      vatCents: includedVat(priced.totalCents),
      customerName: input.customer?.name.trim() ?? '',
      customerEmail: input.customer?.email?.trim().toLowerCase() ?? null,
      ...(customerUserId ? { customerUserId } : {}),
      payAtCounter: input.payAtCounter ?? false,
      menuVersionId: menu.versionId,
      accessTokenHash: hashToken(accessToken),
      requestHash,
      idempotencyKey,
      expiresAt: new Date(at.getTime() + PAYMENT_WINDOW_MS[channel]).toISOString(),
      timeline: [{ status: 'awaiting_payment', at: at.toISOString() }],
    });

    if (created === 'duplicate') {
      // Two requests with the same key in parallel: the other one won. Return its order.
      const winner = await orders.findByIdempotencyKey(ctx, idempotencyKey);
      if (!winner) throw new Error('Duplicate order without a winner');
      return {
        order: toOrder(winner),
        accessToken: await rotateAccess(ctx, winner),
        replayed: true,
      };
    }
    const order = toOrder(created);
    // The counter sees its own orders and the kiosk "pay at the counter" ones appear in the queue.
    if (channel === 'pos' || order.payAtCounter) await announce(order, []);
    return { order, accessToken, replayed: false };
  }

  return {
    /** The online order (guest or customer) or the kiosk one (the store device). */
    async create(
      storeId: string,
      input: CreateOrder,
      idempotencyKey: string,
      principal: Principal | null,
    ) {
      const channel = await publicChannel(storeId, principal);
      checkChannelRules(channel, input);
      // A person with a session: the order goes on their account (the id comes from the session, never the body).
      const customerUserId = principal?.kind === 'user' ? principal.userId : undefined;
      return place(storeId, input, idempotencyKey, channel, customerUserId);
    },

    /** The counter records an order (the route already requires `order:create` and a person). */
    async createAtCounter(ctx: StoreContext, input: CreateOrder, idempotencyKey: string) {
      checkChannelRules('pos', input);
      return place(ctx.storeId, input, idempotencyKey, 'pos');
    },

    /**
     * Views an order: the guest with the token of THEIR order, or a person with
     * `order:view` in the order's store. Any other case is 404, so as not to confirm
     * that the order exists.
     */
    async getForViewer(orderId: string, viewer: OrderViewer): Promise<Order> {
      const record = await orders.findByIdForAuthorization(orderId);
      if (!record) throw notFound();
      if (viewer.token && hashToken(viewer.token) === record.accessTokenHash)
        return toOrder(record);
      // The person who placed it with their account (on another device, without the order cookie).
      if (
        viewer.principal?.kind === 'user' &&
        record.customerUserId !== undefined &&
        record.customerUserId === viewer.principal.userId
      ) {
        return toOrder(record);
      }
      if (viewer.principal) {
        const access = await accessForStore(deps.access, viewer.principal, record.storeId);
        if (access?.permissions.has('order:view')) return toOrder(record);
      }
      throw notFound();
    },

    /** For `payments`: only the order's owner (the order cookie) can pay it. */
    async authorizeGuest(orderId: string, token: string | undefined): Promise<OrderRecord> {
      const record = await orders.findByIdForAuthorization(orderId);
      if (!record || !token || hashToken(token) !== record.accessTokenHash) throw notFound();
      return record;
    },

    /** For `payments` (counter payment): the staff of the order's store, with this permission. */
    authorizeStaff,

    /**
     * For `payments`, inside the webhook or counter-payment transaction. Creates the
     * station tickets.
     * null = it was no longer unpaid.
     */
    async markPaid(ctx: StoreContext, orderId: string, at: Date): Promise<Order | null> {
      const current = await orders.findByIdForAuthorization(orderId);
      if (!current) return null;
      const record = await orders.markPaid(ctx, orderId, at, ticketsFor(current.items));
      return record ? toOrder(record) : null;
    },

    /** After the payment commit: notifies every screen. */
    announce,

    // ------------------------------------------------------------ kitchen and counter

    /** Advances a station's ticket: start, done, or undo (up to 60 s after done). */
    async advanceTicket(
      orderId: string,
      stationTypeId: string,
      principal: Principal,
      action: TicketTransition['action'],
    ): Promise<Order> {
      const { ctx, record, access } = await authorizeStaff(orderId, principal, 'ticket:advance');
      if (!record.tickets.some((t) => t.stationTypeId === stationTypeId)) throw notFound();
      // A station KDS only advances the tickets of ITS stations.
      if (!canUseStation(access, stationTypeId)) throw forbidden('Esta posição não é deste ecrã');
      const at = now();
      const updated =
        action === 'start'
          ? await orders.startTicket(ctx, orderId, stationTypeId, at)
          : action === 'done'
            ? await orders.finishTicket(ctx, orderId, stationTypeId, at)
            : await orders.undoTicket(
                ctx,
                orderId,
                stationTypeId,
                new Date(at.getTime() - UNDO_WINDOW_MS),
              );
      // null: the ticket was no longer in the source state (another click won, or the time ran out).
      if (!updated) throw conflict(`Não é possível "${action}" este ticket agora`);
      await announce(toOrder(updated), [stationTypeId]);
      return toOrder(updated);
    },

    /** Assembly marks it ready (only with every ticket done); the counter hands it over. */
    async transition(
      orderId: string,
      principal: Principal,
      action: 'ready' | 'collect',
    ): Promise<Order> {
      const permission: Permission = action === 'ready' ? 'order:ready' : 'order:collect';
      const { ctx } = await authorizeStaff(orderId, principal, permission);
      const updated =
        action === 'ready'
          ? await orders.markReady(ctx, orderId, now())
          : await orders.markCollected(ctx, orderId, now());
      if (!updated) {
        throw conflict(
          action === 'ready'
            ? 'O pedido não está em preparação, ou ainda há posições por acabar'
            : 'O pedido não está pronto',
        );
      }
      const order = toOrder(updated);
      // Once ready or collected, the order leaves the station queues.
      await announce(
        order,
        order.tickets.map((t) => t.stationTypeId),
      );
      return order;
    },

    /** A station queue: orders in progress with a ticket for this station. */
    async stationQueue(ctx: StoreContext, stationTypeId: string): Promise<Order[]> {
      return (await orders.listForStation(ctx, stationTypeId, queueSince())).map(toOrder);
    },

    /** The volume view of a ready-stock station. */
    async stationVolume(ctx: StoreContext, stationTypeId: string): Promise<StationVolume> {
      const at = now();
      const items = await orders.stockVolume(
        ctx,
        stationTypeId,
        new Date(at.getTime() - VOLUME_WINDOW_MS),
        new Date(at.getTime() - VOLUME_RECENT_MS),
      );
      return {
        stationTypeId,
        recentMinutes: VOLUME_RECENT_MS / 60_000,
        windowMinutes: VOLUME_WINDOW_MS / 60_000,
        items,
        generatedAt: at.toISOString(),
      };
    },

    /** Assembly: paid and preparing (to put together), and ready (to hand over). */
    async assemblyQueue(ctx: StoreContext): Promise<Order[]> {
      return (await orders.listByStatus(ctx, ['paid', 'preparing', 'ready'], queueSince())).map(
        toOrder,
      );
    },

    /** The store order list (manager), newest first. */
    async page(ctx: StoreContext, query: OrderListQuery): Promise<OrderPage> {
      const limit = query.limit ?? PAGE_LIMIT;
      const rows = await orders.page(
        ctx,
        { status: query.status },
        decodeCursor(query.cursor),
        limit,
      );
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      return {
        items: items.map(toOrder),
        ...(rows.length > limit && last
          ? { nextCursor: encodeCursor({ at: new Date(last.createdAt), id: last.id }) }
          : {}),
      };
    },

    /** "My orders": the account's orders, across all chains, newest first. */
    async myOrders(userId: string, query: MyOrdersQuery): Promise<MyOrdersPage> {
      const limit = query.limit ?? MY_ORDERS_LIMIT;
      const rows = await orders.pageForCustomer(userId, decodeCursor(query.cursor), limit);
      const records = rows.slice(0, limit);
      // Few different stores per page: one read per store, outside any transaction.
      const storeIds = [...new Set(records.map((r) => r.storeId))];
      const cards = new Map(
        await Promise.all(storeIds.map(async (id) => [id, await deps.storeCard(id)] as const)),
      );
      const items = records.flatMap((record) => {
        const card = cards.get(record.storeId);
        return card ? [{ order: toOrder(record), ...card }] : [];
      });
      const last = records.at(-1);
      return {
        items,
        ...(rows.length > limit && last
          ? { nextCursor: encodeCursor({ at: new Date(last.createdAt), id: last.id }) }
          : {}),
      };
    },

    /** Account deletion (called by `identity`, inside its transaction). */
    async forgetCustomer(userId: string): Promise<number> {
      return orders.forgetCustomer(userId);
    },

    /** For `payments`, inside the cancel transaction. null = it could no longer be cancelled. */
    async cancel(ctx: StoreContext, orderId: string, at: Date, reason: string) {
      const record = await orders.cancel(ctx, orderId, at, reason);
      return record ? toOrder(record) : null;
    },

    /** For `payments`, inside a refund transaction. null = state or amount. */
    async addRefund(
      ctx: StoreContext,
      orderId: string,
      amountCents: number,
      statuses: OrderStatus[],
    ) {
      const record = await orders.addRefund(ctx, orderId, amountCents, statuses);
      return record ? toOrder(record) : null;
    },

    /** The two counter queues: awaiting payment and ready to hand over. */
    async posQueues(ctx: StoreContext): Promise<PosView> {
      const [awaiting, ready] = await Promise.all([
        orders.listAwaitingAtCounter(ctx),
        orders.listByStatus(ctx, ['ready'], queueSince()),
      ]);
      return {
        awaitingPayment: awaiting.map(toOrder),
        ready: ready.sort((a, b) => (a.readyAt ?? '').localeCompare(b.readyAt ?? '')).map(toOrder),
      };
    },

    /** The status board: numbers only. */
    async board(ctx: StoreContext): Promise<BoardView> {
      const records = await orders.listByStatus(ctx, ['paid', 'preparing', 'ready'], queueSince());
      const entry = (r: OrderRecord) => ({ orderId: r.id, number: r.number });
      return {
        preparing: records.filter((r) => r.status !== 'ready').map(entry),
        ready: records
          .filter((r) => r.status === 'ready')
          .sort((a, b) => (b.readyAt ?? '').localeCompare(a.readyAt ?? ''))
          .map(entry),
      };
    },
  };
}

export type OrdersService = ReturnType<typeof createOrdersService>;
