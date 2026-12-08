import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  ApiError,
  BoardView,
  CreateOrder,
  IdempotencyHeaders,
  MyOrdersPage,
  MyOrdersQuery,
  Order,
  OrderList,
  OrderListQuery,
  OrderPage,
  OrderParams,
  OrderTransition,
  PosView,
  StationQuery,
  StationVolume,
  StoreParams,
  TicketParams,
  TicketTransition,
  TotalChanged,
} from '@comanda/contract';
import { auditContextOf, type AuditContext } from '../../platform/audit.ts';
import { forbidden } from '../../platform/errors.ts';
import {
  accessOf,
  canUseStation,
  principalOf,
  userIdOf,
  type Guards,
  type Principal,
} from '../../platform/identity/index.ts';
import { limitBy, type HitCounter } from '../../platform/rate-limit.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import type { OrdersService } from './service.ts';

export const ORDER_COOKIE = 'comanda_order';
const ORDER_ACCESS_MAX_AGE_S = 2 * 24 * 60 * 60;
/**
 * At the kiosk the cookie only serves to pay right there: it is short-lived, so the kiosk
 * browser does not pile up the cookies of hundreds of customers.
 */
const KIOSK_ORDER_ACCESS_MAX_AGE_S = 30 * 60;

/**
 * The order access cookie is bound to the `/api/orders/<id>` path: the browser only sends
 * it on that order's requests, and a guest can have several orders, one cookie each.
 */
function setOrderCookie(
  reply: FastifyReply,
  order: { id: string; channel: string },
  token: string,
  secure: boolean,
) {
  reply.setCookie(ORDER_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: `/api/orders/${order.id}`,
    maxAge: order.channel === 'kiosk' ? KIOSK_ORDER_ACCESS_MAX_AGE_S : ORDER_ACCESS_MAX_AGE_S,
  });
}

export interface OrderRouteOptions {
  service: OrdersService;
  guards: Guards;
  secureCookies: boolean;
  /**
   * Cancelling belongs to the `payments` module (on a paid order it returns the money), but
   * the action is an order transition. It is wired by a function in `app.ts`: `orders` does
   * not import `payments` (which already depends on it).
   */
  cancel(orderId: string, principal: Principal, who: AuditContext, reason: string): Promise<Order>;
  /** Order creation limits (per minute): per client and per organization. */
  orderRateLimit: {
    perClient: number;
    perOrganization: number;
    /** A store's organization (from `tenancy`), for the per-organization limit key. */
    organizationOf(storeId: string): Promise<string | undefined>;
    /** Where the per-organization limit is counted (Redis with several instances). */
    counter: HitCounter;
  };
}

/** `/stores/:sid/...` routes with a store guard always have `storeId` in the context. */
function storeContext(request: Parameters<typeof accessOf>[0]): StoreContext {
  const { tenant } = accessOf(request);
  if (tenant.storeId === undefined) throw new Error('Store guard without storeId');
  return { organizationId: tenant.organizationId, storeId: tenant.storeId };
}

/** The `sid` from the params, without `as` (the limit key generator runs before typed validation). */
function storeIdParam(params: unknown): string | undefined {
  return typeof params === 'object' &&
    params !== null &&
    'sid' in params &&
    typeof params.sid === 'string'
    ? params.sid
    : undefined;
}

const security = [{ sessionCookie: [] }];
const staffErrors = { 400: ApiError, 401: ApiError, 403: ApiError, 404: ApiError } as const;

export function orderRoutes({
  service,
  guards,
  secureCookies,
  cancel,
  orderRateLimit,
}: OrderRouteOptions): FastifyPluginAsyncTypebox {
  const tags = ['pedidos'];
  const kitchenTags = ['cozinha e balcão'];
  const store = { store: 'sid' } as const;
  return async (app) => {
    // ------------------------------------------------------------ order creation limits
    // Two limits on the same route, with the counters in Redis (every instance counts
    // together). The plugin applies only ONE limit per request, so the organization one is
    // a counter of its own (`limitBy`). The keys do not depend on the route: an online order
    // and a counter one spend the same organization limit.
    const createLimits = [
      // Per client: the paired screen, the person with a session or, for an anonymous
      // customer, the IP (the real one, through Caddy's X-Forwarded-For).
      app.rateLimit({
        max: orderRateLimit.perClient,
        timeWindow: '1 minute',
        keyGenerator: (request) => {
          const p = request.principal;
          return p?.kind === 'device'
            ? `order:device:${p.deviceId}`
            : p?.kind === 'user'
              ? `order:user:${p.userId}`
              : `order:ip:${request.ip}`;
        },
      }),
      // Per organization ("noisy neighbour"): one chain's peak does not slow the others down.
      limitBy({
        counter: orderRateLimit.counter,
        max: orderRateLimit.perOrganization,
        windowMs: 60_000,
        key: async (request) => {
          const sid = storeIdParam(request.params);
          const organizationId = sid ? await orderRateLimit.organizationOf(sid) : undefined;
          // Unknown store: the route answers 404 next; the key just must not be shared.
          return organizationId ? `order:org:${organizationId}` : `order:store:${sid ?? '?'}`;
        },
      }),
    ];

    // ------------------------------------------------------------ screen queues
    app.get(
      '/stores/:sid/kitchen',
      {
        preHandler: guards.requirePermission('ticket:advance', store),
        schema: {
          tags: kitchenTags,
          security,
          summary: 'A station queue: orders in progress with one of its tickets',
          params: StoreParams,
          querystring: StationQuery,
          response: { 200: OrderList, ...staffErrors },
        },
      },
      async (request) => {
        // A station KDS only sees the queue of ITS stations.
        if (!canUseStation(accessOf(request), request.query.station)) {
          throw forbidden('Esta posição não é deste ecrã');
        }
        return { items: await service.stationQueue(storeContext(request), request.query.station) };
      },
    );

    app.get(
      '/stores/:sid/volume',
      {
        preHandler: guards.requirePermission('ticket:advance', store),
        schema: {
          tags: kitchenTags,
          security,
          summary:
            'A vista de volume de uma posição de stock pronto: unidades pedidas nos últimos 10 e 60 minutos',
          params: StoreParams,
          querystring: StationQuery,
          response: { 200: StationVolume, ...staffErrors },
        },
      },
      async (request) => {
        // Like the queue: a station KDS only sees ITS stations.
        if (!canUseStation(accessOf(request), request.query.station)) {
          throw forbidden('Esta posição não é deste ecrã');
        }
        return service.stationVolume(storeContext(request), request.query.station);
      },
    );

    app.get(
      '/stores/:sid/assembly',
      {
        preHandler: guards.requirePermission('order:ready', store),
        schema: {
          tags: kitchenTags,
          security,
          summary: 'Assembly: paid, preparing and ready orders',
          params: StoreParams,
          response: { 200: OrderList, ...staffErrors },
        },
      },
      async (request) => ({ items: await service.assemblyQueue(storeContext(request)) }),
    );

    app.get(
      '/stores/:sid/board',
      {
        preHandler: guards.requireAccess(store),
        schema: {
          tags: kitchenTags,
          security,
          summary: 'The status board: numbers only',
          params: StoreParams,
          response: { 200: BoardView, 400: ApiError, 401: ApiError, 404: ApiError },
        },
      },
      async (request) => service.board(storeContext(request)),
    );

    // ------------------------------------------------------------ transitions
    app.post(
      '/orders/:id/tickets/:stationTypeId/transitions',
      {
        preHandler: guards.requireAuth,
        schema: {
          tags: kitchenTags,
          security,
          summary: "Advances a station's ticket (start, done, undo within 60 s)",
          params: TicketParams,
          body: TicketTransition,
          response: { 200: Order, ...staffErrors, 409: ApiError },
        },
      },
      async (request) =>
        service.advanceTicket(
          request.params.id,
          request.params.stationTypeId,
          principalOf(request),
          request.body.action,
        ),
    );

    app.post(
      '/orders/:id/transitions',
      {
        preHandler: guards.requireAuth,
        schema: {
          tags: kitchenTags,
          security,
          summary:
            'A montagem marca pronto; o balcão entrega; o gerente anula (com motivo e reembolso)',
          params: OrderParams,
          body: OrderTransition,
          response: { 200: Order, ...staffErrors, 409: ApiError },
        },
      },
      async (request) => {
        const { body } = request;
        if (body.action === 'cancel') {
          return cancel(
            request.params.id,
            principalOf(request),
            auditContextOf(request),
            body.reason,
          );
        }
        return service.transition(request.params.id, principalOf(request), body.action);
      },
    );

    app.get(
      '/stores/:sid/orders',
      {
        preHandler: guards.requirePermission('order:view', store),
        schema: {
          tags,
          security,
          summary: "The store's orders, newest first (by cursor)",
          params: StoreParams,
          querystring: OrderListQuery,
          response: { 200: OrderPage, ...staffErrors },
        },
      },
      async (request) => service.page(storeContext(request), request.query),
    );

    app.post(
      '/stores/:sid/orders',
      {
        preHandler: createLimits,
        schema: {
          tags,
          summary:
            'Cria um pedido por pagar: online, ou no quiosque (o servidor calcula os preços)',
          params: StoreParams,
          headers: IdempotencyHeaders,
          body: CreateOrder,
          response: {
            201: Order,
            200: Order, // the same Idempotency-Key: the same order
            400: ApiError,
            403: ApiError,
            404: ApiError,
            409: TotalChanged,
            422: ApiError,
            429: ApiError,
          },
        },
      },
      async (request, reply) => {
        const { order, accessToken, replayed } = await service.create(
          request.params.sid,
          request.body,
          request.headers['idempotency-key'],
          request.principal,
        );
        setOrderCookie(reply, order, accessToken, secureCookies);
        return reply.code(replayed ? 200 : 201).send(order);
      },
    );

    // ------------------------------------------------------------ caixa (POS)
    const posTags = ['caixa'];
    app.post(
      '/stores/:sid/pos/orders',
      {
        // `order:create` also belongs to the kiosk: the counter additionally requires a PERSON.
        preHandler: [
          guards.requirePermission('order:create', store),
          guards.requireUser,
          ...createLimits,
        ],
        schema: {
          tags: posTags,
          security,
          summary: 'The counter records an order (unpaid until charged)',
          params: StoreParams,
          headers: IdempotencyHeaders,
          body: CreateOrder,
          response: {
            201: Order,
            200: Order,
            ...staffErrors,
            409: TotalChanged,
            422: ApiError,
            429: ApiError,
          },
        },
      },
      async (request, reply) => {
        const { order, replayed } = await service.createAtCounter(
          storeContext(request),
          request.body,
          request.headers['idempotency-key'],
        );
        // No order cookie: the staff sees it through their session (`order:view`).
        return reply.code(replayed ? 200 : 201).send(order);
      },
    );

    app.get(
      '/stores/:sid/pos',
      {
        preHandler: guards.requirePermission('payment:record', store),
        schema: {
          tags: posTags,
          security,
          summary: 'The counter queues: awaiting payment and ready to hand over',
          params: StoreParams,
          response: { 200: PosView, ...staffErrors },
        },
      },
      async (request) => service.posQueues(storeContext(request)),
    );

    app.get(
      '/me/orders',
      {
        preHandler: guards.requireUser,
        schema: {
          tags: ['contas e sessão'],
          security,
          summary: 'My orders (placed with this account), across all chains, by cursor',
          querystring: MyOrdersQuery,
          response: { 200: MyOrdersPage, 400: ApiError, 401: ApiError, 403: ApiError },
        },
      },
      async (request) => service.myOrders(userIdOf(request), request.query),
    );

    app.get(
      '/orders/:id',
      {
        schema: {
          tags,
          summary: 'Order detail: the customer who placed it, or the store staff',
          params: OrderParams,
          response: { 200: Order, 400: ApiError, 404: ApiError },
        },
      },
      async (request) =>
        service.getForViewer(request.params.id, {
          token: request.cookies[ORDER_COOKIE],
          principal: request.principal,
        }),
    );
  };
}
