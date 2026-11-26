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
 * Quanto tempo um pedido pode ficar por pagar (plano, §5): 15 minutos no online e 10 no
 * quiosque. Na caixa também 10: um pedido registado e abandonado não fica na fila.
 */
export const PAYMENT_WINDOW_MS: Readonly<Record<OrderChannel, number>> = {
  online: 15 * 60 * 1000,
  kiosk: 10 * 60 * 1000,
  pos: 10 * 60 * 1000,
};
/**
 * As filas (cozinha, montagem, ecrã de estado, "prontos" da caixa) só mostram pedidos
 * pagos nas últimas 12 horas. Num serviço rápido nenhum pedido espera tanto: o que lá
 * ficasse seria um pedido esquecido (de ontem), que o gerente resolve na lista da loja.
 * Um filtro pelo "dia de negócio" esconderia um pedido pago às 23:59 ainda por fazer.
 */
export const QUEUE_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * A vista de volume (plano, §4.4): o que se pediu nos últimos 10 minutos guia o próximo
 * lote; a última hora dá o ritmo para comparar.
 */
export const VOLUME_RECENT_MS = 10 * 60 * 1000;
export const VOLUME_WINDOW_MS = 60 * 60 * 1000;
const PAGE_LIMIT = 30;
const MY_ORDERS_LIMIT = 20;

/** Um ticket feito pode voltar atrás durante 60 s, para corrigir um toque errado. */
export const UNDO_WINDOW_MS = 60 * 1000;

export interface OrdersDeps {
  orders: OrderRepository;
  /** O menu ativo da loja com os preços da sua tabela (módulo `catalog`). */
  pricedMenu(storeId: string): Promise<PricedMenu | null>;
  access: AccessResolver;
  bus: EventBus;
  /** O nome e o slug da loja e da cadeia (módulo `tenancy`), para o histórico. */
  storeCard(storeId: string): Promise<Pick<MyOrder, 'store' | 'organization'> | null>;
  now?: () => Date;
}

/** Quem está a ver um pedido: o token do cookie do pedido e/ou um principal (pessoa ou ecrã). */
export interface OrderViewer {
  token: string | undefined;
  principal: Principal | null;
}

/** Compara o corpo de dois pedidos com a mesma chave de idempotência. */
function hashRequest(input: CreateOrder): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export function createOrdersService(deps: OrdersDeps) {
  const { orders, bus } = deps;
  const now = deps.now ?? (() => new Date());

  /** Dá um token novo ao pedido e devolve-o (só o hash fica na base de dados). */
  async function rotateAccess(ctx: StoreContext, record: OrderRecord) {
    const token = generateToken();
    await orders.setAccessTokenHash(ctx, record.id, hashToken(token));
    return token;
  }

  /**
   * A equipa da loja do pedido, com esta permissão. Sem papel na loja → 404 (não se
   * confirma que o pedido existe); com papel mas sem a permissão → 403.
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
  /** O início da janela das filas. */
  const queueSince = () => new Date(now().getTime() - QUEUE_WINDOW_MS);

  /**
   * De que canal vem um pedido público. Um quiosque emparelhado com esta loja → `kiosk`;
   * outro dispositivo, ou um ecrã de outra loja, não cria pedidos (404/403). Uma pessoa
   * (com ou sem conta) → `online`: a caixa tem a sua própria rota.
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

  /** As regras de cada canal que o esquema sozinho não exprime. */
  function checkChannelRules(channel: OrderChannel, input: CreateOrder) {
    if (channel === 'online' && !input.customer?.email) {
      throw badRequest('O pedido online precisa do nome e do email do cliente');
    }
    if (input.payAtCounter && channel !== 'kiosk') {
      throw badRequest('"Pagar na caixa" só existe no quiosque');
    }
  }

  /**
   * Cria um pedido por pagar. Os preços vêm do menu ativo da loja: o browser manda
   * só ids e quantidades. Devolve também o token de acesso, para o cookie.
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

    // Idempotência: a mesma chave devolve o mesmo pedido, em vez de criar outro.
    const existing = await orders.findByIdempotencyKey(ctx, idempotencyKey);
    if (existing) {
      if (existing.requestHash !== requestHash || existing.channel !== channel) {
        throw unprocessable('Esta Idempotency-Key já foi usada com outro pedido');
      }
      // A primeira resposta (com o cookie) pode ter-se perdido: emite-se um token novo.
      return {
        order: toOrder(existing),
        accessToken: await rotateAccess(ctx, existing),
        replayed: true,
      };
    }

    const priced = priceOrder(menu, input.items);
    if (!priced.ok) throw unprocessable('O pedido não respeita o menu', priced.problems);
    if (priced.totalCents !== input.expectedTotalCents) {
      // O menu mudou desde que o cliente viu o carrinho: mostra-se o novo total.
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
      // Dois pedidos com a mesma chave em paralelo: o outro ganhou. Devolve-se o dele.
      const winner = await orders.findByIdempotencyKey(ctx, idempotencyKey);
      if (!winner) throw new Error('Pedido duplicado sem vencedor');
      return {
        order: toOrder(winner),
        accessToken: await rotateAccess(ctx, winner),
        replayed: true,
      };
    }
    const order = toOrder(created);
    // A caixa vê aparecer na fila os seus pedidos e os do quiosque com "pagar na caixa".
    if (channel === 'pos' || order.payAtCounter) await announce(order, []);
    return { order, accessToken, replayed: false };
  }

  return {
    /** O pedido online (convidado ou cliente) ou do quiosque (o dispositivo da loja). */
    async create(
      storeId: string,
      input: CreateOrder,
      idempotencyKey: string,
      principal: Principal | null,
    ) {
      const channel = await publicChannel(storeId, principal);
      checkChannelRules(channel, input);
      // Uma pessoa com sessão: o pedido fica na sua conta (o id vem da sessão, nunca do corpo).
      const customerUserId = principal?.kind === 'user' ? principal.userId : undefined;
      return place(storeId, input, idempotencyKey, channel, customerUserId);
    },

    /** A caixa regista um pedido ao balcão (a rota já exige `order:create` e uma pessoa). */
    async createAtCounter(ctx: StoreContext, input: CreateOrder, idempotencyKey: string) {
      checkChannelRules('pos', input);
      return place(ctx.storeId, input, idempotencyKey, 'pos');
    },

    /**
     * Vê um pedido: o convidado com o token do SEU pedido, ou uma pessoa com
     * `order:view` na loja do pedido. Qualquer outro caso é 404, para não confirmar
     * que o pedido existe.
     */
    async getForViewer(orderId: string, viewer: OrderViewer): Promise<Order> {
      const record = await orders.findByIdForAuthorization(orderId);
      if (!record) throw notFound();
      if (viewer.token && hashToken(viewer.token) === record.accessTokenHash)
        return toOrder(record);
      // A pessoa que o fez com a sua conta (noutro aparelho, sem o cookie do pedido).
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

    /** Para o `payments`: só o dono do pedido (o cookie do pedido) o pode pagar. */
    async authorizeGuest(orderId: string, token: string | undefined): Promise<OrderRecord> {
      const record = await orders.findByIdForAuthorization(orderId);
      if (!record || !token || hashToken(token) !== record.accessTokenHash) throw notFound();
      return record;
    },

    /** Para o `payments` (registo na caixa): a equipa da loja do pedido, com esta permissão. */
    authorizeStaff,

    /**
     * Para o `payments`, dentro da transação do webhook ou do registo na caixa. Cria os
     * tickets das posições.
     * null = já não estava por pagar.
     */
    async markPaid(ctx: StoreContext, orderId: string, at: Date): Promise<Order | null> {
      const current = await orders.findByIdForAuthorization(orderId);
      if (!current) return null;
      const record = await orders.markPaid(ctx, orderId, at, ticketsFor(current.items));
      return record ? toOrder(record) : null;
    },

    /** Depois do commit do pagamento: avisa todos os ecrãs. */
    announce,

    // ------------------------------------------------------------ cozinha e balcão

    /** Avança o ticket de uma posição: start, done, ou undo (até 60 s depois de feito). */
    async advanceTicket(
      orderId: string,
      stationTypeId: string,
      principal: Principal,
      action: TicketTransition['action'],
    ): Promise<Order> {
      const { ctx, record, access } = await authorizeStaff(orderId, principal, 'ticket:advance');
      if (!record.tickets.some((t) => t.stationTypeId === stationTypeId)) throw notFound();
      // Um KDS de posição só avança os tickets das SUAS posições.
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
      // null: o ticket já não estava no estado de origem (outro clique ganhou, ou passou o prazo).
      if (!updated) throw conflict(`Não é possível "${action}" este ticket agora`);
      await announce(toOrder(updated), [stationTypeId]);
      return toOrder(updated);
    },

    /** A montagem marca pronto (só com todos os tickets feitos); o balcão entrega. */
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
      // Ao ficar pronto ou entregue, o pedido sai das filas das posições.
      await announce(
        order,
        order.tickets.map((t) => t.stationTypeId),
      );
      return order;
    },

    /** A fila de uma posição: pedidos em curso com um ticket desta posição. */
    async stationQueue(ctx: StoreContext, stationTypeId: string): Promise<Order[]> {
      return (await orders.listForStation(ctx, stationTypeId, queueSince())).map(toOrder);
    },

    /** A vista de volume de uma posição de stock pronto. */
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

    /** A montagem: pagos e em preparação (a juntar), e prontos (a entregar). */
    async assemblyQueue(ctx: StoreContext): Promise<Order[]> {
      return (await orders.listByStatus(ctx, ['paid', 'preparing', 'ready'], queueSince())).map(
        toOrder,
      );
    },

    /** A lista de pedidos da loja (gerente), do mais recente para o mais antigo. */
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

    /** "Os meus pedidos": os da conta, em todas as cadeias, do mais recente. */
    async myOrders(userId: string, query: MyOrdersQuery): Promise<MyOrdersPage> {
      const limit = query.limit ?? MY_ORDERS_LIMIT;
      const rows = await orders.pageForCustomer(userId, decodeCursor(query.cursor), limit);
      const records = rows.slice(0, limit);
      // Poucas lojas diferentes por página: uma leitura por loja, fora de qualquer transação.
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

    /** Apagar a conta (chamado pelo `identity`, dentro da sua transação). */
    async forgetCustomer(userId: string): Promise<number> {
      return orders.forgetCustomer(userId);
    },

    /** Para o `payments`, dentro da transação de anular. null = já não se podia anular. */
    async cancel(ctx: StoreContext, orderId: string, at: Date, reason: string) {
      const record = await orders.cancel(ctx, orderId, at, reason);
      return record ? toOrder(record) : null;
    },

    /** Para o `payments`, dentro da transação de um reembolso. null = estado ou valor. */
    async addRefund(
      ctx: StoreContext,
      orderId: string,
      amountCents: number,
      statuses: OrderStatus[],
    ) {
      const record = await orders.addRefund(ctx, orderId, amountCents, statuses);
      return record ? toOrder(record) : null;
    },

    /** As duas filas da caixa: a aguardar pagamento e prontos a entregar. */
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

    /** O ecrã de estado: só números. */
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
