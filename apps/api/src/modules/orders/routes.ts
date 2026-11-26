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
 * No quiosque o cookie só serve para pagar ali mesmo: dura pouco, para o browser do
 * quiosque não acumular os cookies de centenas de clientes.
 */
const KIOSK_ORDER_ACCESS_MAX_AGE_S = 30 * 60;

/**
 * O cookie de acesso ao pedido fica preso ao caminho `/api/orders/<id>`: o browser só o
 * envia nos pedidos desse pedido, e um convidado pode ter vários pedidos, um cookie cada.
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
   * Anular é do módulo `payments` (num pedido pago, devolve o dinheiro), mas a ação é uma
   * transição do pedido. Liga-se por função em `app.ts`: o `orders` não importa o
   * `payments` (que já depende dele).
   */
  cancel(orderId: string, principal: Principal, who: AuditContext, reason: string): Promise<Order>;
  /** Limites para criar pedidos (por minuto): por cliente e por organização. */
  orderRateLimit: {
    perClient: number;
    perOrganization: number;
    /** A organização de uma loja (do `tenancy`), para a chave do limite por organização. */
    organizationOf(storeId: string): Promise<string | undefined>;
    /** Onde se conta o limite por organização (Redis com várias instâncias). */
    counter: HitCounter;
  };
}

/** As rotas `/stores/:sid/...` com guarda de loja têm sempre `storeId` no contexto. */
function storeContext(request: Parameters<typeof accessOf>[0]): StoreContext {
  const { tenant } = accessOf(request);
  if (tenant.storeId === undefined) throw new Error('Guarda de loja sem storeId');
  return { organizationId: tenant.organizationId, storeId: tenant.storeId };
}

/** O `sid` dos parâmetros, sem `as` (o gerador da chave do limite corre antes da validação tipada). */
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
    // ------------------------------------------------------------ limites para criar pedidos
    // Dois limites na mesma rota, com os contadores no Redis (todas as instâncias contam
    // juntas). O plugin só aplica UM limite por pedido, por isso o da organização é um
    // contador próprio (`limitBy`). As chaves não dependem da rota: um pedido online e um
    // da caixa gastam o mesmo limite da organização.
    const createLimits = [
      // Por cliente: o ecrã emparelhado, a pessoa com sessão ou, para um cliente anónimo,
      // o IP (o real, pelo X-Forwarded-For do Caddy).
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
      // Por organização ("vizinho barulhento"): o pico de uma cadeia não abranda as outras.
      limitBy({
        counter: orderRateLimit.counter,
        max: orderRateLimit.perOrganization,
        windowMs: 60_000,
        key: async (request) => {
          const sid = storeIdParam(request.params);
          const organizationId = sid ? await orderRateLimit.organizationOf(sid) : undefined;
          // Loja desconhecida: a rota responde 404 a seguir; a chave só não pode ser partilhada.
          return organizationId ? `order:org:${organizationId}` : `order:store:${sid ?? '?'}`;
        },
      }),
    ];

    // ------------------------------------------------------------ filas dos ecrãs
    app.get(
      '/stores/:sid/kitchen',
      {
        preHandler: guards.requirePermission('ticket:advance', store),
        schema: {
          tags: kitchenTags,
          security,
          summary: 'A fila de uma posição: pedidos em curso com um ticket dela',
          params: StoreParams,
          querystring: StationQuery,
          response: { 200: OrderList, ...staffErrors },
        },
      },
      async (request) => {
        // Um KDS de posição só vê a fila das SUAS posições.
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
        // Como a fila: um KDS de posição só vê as SUAS posições.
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
          summary: 'A montagem: pedidos pagos, em preparação e prontos',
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
          summary: 'O ecrã de estado: só números',
          params: StoreParams,
          response: { 200: BoardView, 400: ApiError, 401: ApiError, 404: ApiError },
        },
      },
      async (request) => service.board(storeContext(request)),
    );

    // ------------------------------------------------------------ transições
    app.post(
      '/orders/:id/tickets/:stationTypeId/transitions',
      {
        preHandler: guards.requireAuth,
        schema: {
          tags: kitchenTags,
          security,
          summary: 'Avança o ticket de uma posição (start, done, undo até 60 s)',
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
          summary: 'Os pedidos da loja, do mais recente para o mais antigo (por cursor)',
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
            200: Order, // a mesma Idempotency-Key: o mesmo pedido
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
        // `order:create` também é do quiosque: a caixa exige, além disso, uma PESSOA.
        preHandler: [
          guards.requirePermission('order:create', store),
          guards.requireUser,
          ...createLimits,
        ],
        schema: {
          tags: posTags,
          security,
          summary: 'A caixa regista um pedido ao balcão (fica por pagar até se cobrar)',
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
        // Sem cookie do pedido: a equipa vê-o pela sua sessão (`order:view`).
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
          summary: 'As filas da caixa: a aguardar pagamento e prontos a entregar',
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
          summary: 'Os meus pedidos (feitos com esta conta), em todas as cadeias, por cursor',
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
          summary: 'Detalhe do pedido: o cliente que o fez, ou a equipa da loja',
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
