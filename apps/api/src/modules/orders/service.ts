import { createHash } from 'node:crypto';
import type {
  BoardUpdateEvent,
  BoardView,
  CreateOrder,
  Order,
  OrderChangedEvent,
  OrderStatusEvent,
  OrderTransition,
  TicketChangedEvent,
  TicketTransition,
} from '@comanda/contract';
import { conflict, forbidden, HttpError, notFound, unprocessable } from '../../platform/errors.ts';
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
import type { OrderRecord, OrderRepository } from './repository.ts';

/** Um pedido online por pagar expira ao fim de 15 minutos (plano, §5). */
export const ONLINE_PAYMENT_WINDOW_MS = 15 * 60 * 1000;
/** Um ticket feito pode voltar atrás durante 60 s, para corrigir um toque errado. */
export const UNDO_WINDOW_MS = 60 * 1000;

export interface OrdersDeps {
  orders: OrderRepository;
  /** O menu ativo da loja com os preços da sua tabela (módulo `catalog`). */
  pricedMenu(storeId: string): Promise<PricedMenu | null>;
  access: AccessResolver;
  bus: EventBus;
  now?: () => Date;
}

/** Quem está a ver um pedido: o token do cookie do pedido e/ou um principal (pessoa ou ecrã). */
export interface OrderViewer {
  token: string | undefined;
  principal: Principal | null;
}

/** O que sai pela API: sem hashes nem dados internos. */
function toOrder(record: OrderRecord): Order {
  const { organizationId: _o, accessTokenHash: _a, requestHash: _r, ...order } = record;
  return order;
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

  /**
   * Avisa os ecrãs de que um pedido mudou. Os eventos são AVISOS mínimos: cada ecrã volta
   * a ler o seu estado por REST. Só o `realtime` escreve nas ligações (regra 11).
   */
  async function announce(
    order: Order,
    stations: string[] = order.tickets.map((t) => t.stationTypeId),
  ) {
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
    await bus.publish(`order:${order.id}`, status);
  }

  return {
    /**
     * Cria um pedido por pagar. Os preços vêm do menu ativo da loja: o browser manda
     * só ids e quantidades. Devolve também o token de acesso, para o cookie.
     */
    async create(
      storeId: string,
      input: CreateOrder,
      idempotencyKey: string,
    ): Promise<{ order: Order; accessToken: string; replayed: boolean }> {
      const menu = await deps.pricedMenu(storeId);
      if (!menu) throw notFound('Esta loja não existe ou ainda não tem menu');
      const ctx: StoreContext = { organizationId: menu.organizationId, storeId };
      const requestHash = hashRequest(input);

      // Idempotência: a mesma chave devolve o mesmo pedido, em vez de criar outro.
      const existing = await orders.findByIdempotencyKey(ctx, idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash) {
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
        channel: 'online',
        fulfillment: input.fulfillment,
        items: priced.items,
        currency: menu.currency,
        totalCents: priced.totalCents,
        vatCents: includedVat(priced.totalCents),
        customerName: input.customer.name.trim(),
        customerEmail: input.customer.email.trim().toLowerCase(),
        menuVersionId: menu.versionId,
        accessTokenHash: hashToken(accessToken),
        requestHash,
        idempotencyKey,
        expiresAt: new Date(at.getTime() + ONLINE_PAYMENT_WINDOW_MS).toISOString(),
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
      return { order: toOrder(created), accessToken, replayed: false };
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

    /**
     * Para o `payments`, dentro da transação do webhook. Cria os tickets das posições.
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
      action: OrderTransition['action'],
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
      return (await orders.listForStation(ctx, stationTypeId)).map(toOrder);
    },

    /** A montagem: pagos e em preparação (a juntar), e prontos (a entregar). */
    async assemblyQueue(ctx: StoreContext): Promise<Order[]> {
      return (await orders.listByStatus(ctx, ['paid', 'preparing', 'ready'])).map(toOrder);
    },

    /** O ecrã de estado: só números. */
    async board(ctx: StoreContext): Promise<BoardView> {
      const records = await orders.listByStatus(ctx, ['paid', 'preparing', 'ready']);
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
