import { createHash } from 'node:crypto';
import type { CreateOrder, Order, OrderPaidEvent, OrderStatusEvent } from '@comanda/contract';
import { HttpError, notFound, unprocessable } from '../../platform/errors.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import { generateToken, hashToken, type AccessResolver } from '../../platform/identity/index.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import type { PricedMenu } from '../catalog/index.ts';
import { businessDate, formatOrderNumber } from './numbering.ts';
import { includedVat, priceOrder } from './pricing.ts';
import type { OrderRecord, OrderRepository } from './repository.ts';

/** Um pedido online por pagar expira ao fim de 15 minutos (plano, §5). */
export const ONLINE_PAYMENT_WINDOW_MS = 15 * 60 * 1000;

export interface OrdersDeps {
  orders: OrderRepository;
  /** O menu ativo da loja com os preços da sua tabela (módulo `catalog`). */
  pricedMenu(storeId: string): Promise<PricedMenu | null>;
  access: AccessResolver;
  bus: EventBus;
  now?: () => Date;
}

/** Quem está a ver um pedido: o token do cookie do pedido e/ou uma pessoa com sessão. */
export interface OrderViewer {
  token: string | undefined;
  userId: string | undefined;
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
      if (viewer.userId) {
        const access = await deps.access.forStore(viewer.userId, record.storeId);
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

    /** Para o `payments`, dentro da transação do webhook. null = já não estava por pagar. */
    async markPaid(ctx: StoreContext, orderId: string, at: Date): Promise<Order | null> {
      const record = await orders.markPaid(ctx, orderId, at);
      return record ? toOrder(record) : null;
    },

    /** Depois do commit: avisa a caixa, a montagem e o cliente que acompanha o pedido. */
    async announcePaid(order: Order): Promise<void> {
      const paid: OrderPaidEvent = {
        type: 'order.paid',
        payload: { orderId: order.id, number: order.number },
      };
      const status: OrderStatusEvent = {
        type: 'order.status',
        payload: { orderId: order.id, status: 'paid' },
      };
      await bus.publish(`pos:${order.storeId}`, paid);
      await bus.publish(`assembly:${order.storeId}`, paid);
      await bus.publish(`order:${order.id}`, status);
    },
  };
}

export type OrdersService = ReturnType<typeof createOrdersService>;
