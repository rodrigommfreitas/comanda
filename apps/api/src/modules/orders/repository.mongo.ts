import type {
  Fulfillment,
  OrderChannel,
  OrderItem,
  OrderStatus,
  Ticket,
  TicketStatus,
} from '@comanda/contract';
import type { QueryFilter, UpdateQuery } from 'mongoose';
import { afterCursor, type CursorPosition } from '../../platform/cursor.ts';
import { isDuplicateKeyError } from '../../platform/db/errors.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import { CounterModel, OrderModel, QUEUE_INDEX } from './model.ts';
import type { NewOrder, OrderRecord, OrderRepository } from './repository.ts';

type StoredTicket = {
  stationTypeId: string;
  status: TicketStatus;
  itemIds: string[];
  startedAt?: Date;
  doneAt?: Date;
};

type StoredOrder = {
  _id: string;
  organizationId: string;
  storeId: string;
  number: string;
  status: OrderStatus;
  channel: OrderChannel;
  fulfillment: Fulfillment;
  items: OrderItem[];
  currency: string;
  totalCents: number;
  vatCents: number;
  menuVersionId: string;
  customer: { name: string; email?: string };
  customerUserId?: string;
  /** Os documentos anteriores a este campo não o têm (= false). */
  payAtCounter?: boolean;
  accessTokenHash: string;
  requestHash: string;
  expiresAt: Date;
  paidAt?: Date;
  readyAt?: Date;
  /** Os documentos anteriores aos reembolsos não o têm (= 0). */
  refundedCents?: number;
  cancelledAt?: Date;
  cancelReason?: string;
  tickets: StoredTicket[];
  timeline: { status: OrderStatus; at: Date }[];
  createdAt: Date;
};

const iso = (d: Date | undefined) => (d ? d.toISOString() : undefined);

function toTicket(t: StoredTicket): Ticket {
  return {
    stationTypeId: t.stationTypeId,
    status: t.status,
    itemIds: t.itemIds,
    ...(t.startedAt ? { startedAt: t.startedAt.toISOString() } : {}),
    ...(t.doneAt ? { doneAt: t.doneAt.toISOString() } : {}),
  };
}

function toRecord(doc: StoredOrder): OrderRecord {
  const paidAt = iso(doc.paidAt);
  const readyAt = iso(doc.readyAt);
  const cancelledAt = iso(doc.cancelledAt);
  return {
    id: doc._id,
    organizationId: doc.organizationId,
    storeId: doc.storeId,
    number: doc.number,
    status: doc.status,
    channel: doc.channel,
    fulfillment: doc.fulfillment,
    items: doc.items.map(({ notes, stationTypeId, ...item }) => ({
      ...item,
      ...(notes ? { notes } : {}),
      ...(stationTypeId ? { stationTypeId } : {}),
    })),
    currency: doc.currency,
    totalCents: doc.totalCents,
    vatCents: doc.vatCents,
    customerName: doc.customer.name,
    ...(doc.customerUserId ? { customerUserId: doc.customerUserId } : {}),
    payAtCounter: doc.payAtCounter ?? false,
    menuVersionId: doc.menuVersionId,
    accessTokenHash: doc.accessTokenHash,
    requestHash: doc.requestHash,
    createdAt: doc.createdAt.toISOString(),
    expiresAt: doc.expiresAt.toISOString(),
    ...(paidAt ? { paidAt } : {}),
    ...(readyAt ? { readyAt } : {}),
    refundedCents: doc.refundedCents ?? 0,
    ...(cancelledAt ? { cancelledAt } : {}),
    ...(doc.cancelReason ? { cancelReason: doc.cancelReason } : {}),
    tickets: (doc.tickets ?? []).map(toTicket),
    timeline: doc.timeline.map((t) => ({ status: t.status, at: t.at.toISOString() })),
  };
}

export class MongoOrderRepository implements OrderRepository {
  /** O filtro de inquilino que TODAS as escritas levam. */
  private scope(ctx: StoreContext, id: string): QueryFilter<StoredOrder> {
    return { _id: id, storeId: ctx.storeId, organizationId: ctx.organizationId };
  }

  private async transition(
    filter: QueryFilter<StoredOrder>,
    update: UpdateQuery<StoredOrder>,
    arrayFilters?: Record<string, unknown>[],
  ): Promise<OrderRecord | null> {
    const doc = await OrderModel.findOneAndUpdate(filter, update, {
      returnDocument: 'after',
      ...(arrayFilters ? { arrayFilters } : {}),
    }).lean<StoredOrder>();
    return doc ? toRecord(doc) : null;
  }

  async nextSequence(ctx: StoreContext, businessDate: string) {
    const counter = await CounterModel.findOneAndUpdate(
      { _id: `${ctx.storeId}:${businessDate}` },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    ).lean<{ seq: number }>();
    if (!counter) throw new Error('Contador não devolvido');
    return counter.seq;
  }

  async create(ctx: StoreContext, order: NewOrder) {
    const { customerName, customerEmail, timeline, expiresAt, ...rest } = order;
    try {
      const doc = await OrderModel.create({
        ...rest,
        organizationId: ctx.organizationId,
        storeId: ctx.storeId,
        customer: { name: customerName, ...(customerEmail ? { email: customerEmail } : {}) },
        expiresAt: new Date(expiresAt),
        timeline: timeline.map((t) => ({ status: t.status, at: new Date(t.at) })),
      });
      return toRecord(doc.toObject<StoredOrder>());
    } catch (error) {
      if (isDuplicateKeyError(error)) return 'duplicate';
      throw error;
    }
  }

  async findByIdempotencyKey(ctx: StoreContext, key: string) {
    const doc = await OrderModel.findOne({
      storeId: ctx.storeId,
      organizationId: ctx.organizationId,
      idempotencyKey: key,
    }).lean<StoredOrder>();
    return doc ? toRecord(doc) : null;
  }

  async findByIdForAuthorization(id: string) {
    const doc = await OrderModel.findById(id).lean<StoredOrder>();
    return doc ? toRecord(doc) : null;
  }

  async setAccessTokenHash(ctx: StoreContext, id: string, hash: string) {
    await OrderModel.updateOne(this.scope(ctx, id), { $set: { accessTokenHash: hash } });
  }

  async markPaid(ctx: StoreContext, id: string, at: Date, tickets: Ticket[]) {
    // Sem nada "por pedido", não há posição que comece: passa logo a `preparing`.
    const steps = tickets.length > 0 ? ['paid'] : ['paid', 'preparing'];
    // O estado de origem está NO FILTRO: se dois webhooks chegarem juntos, só um ganha.
    return this.transition(
      { ...this.scope(ctx, id), status: 'awaiting_payment' },
      {
        $set: { status: steps.at(-1), paidAt: at, tickets },
        $push: { timeline: { $each: steps.map((status) => ({ status, at })) } },
      },
    );
  }

  async startTicket(ctx: StoreContext, id: string, stationTypeId: string, at: Date) {
    const ticketQueued = { $elemMatch: { stationTypeId, status: 'queued' } };
    // A primeira posição a começar põe o pedido em `preparing` (e regista-o na cronologia).
    const first = await this.transition(
      { ...this.scope(ctx, id), status: 'paid', tickets: ticketQueued },
      {
        $set: {
          status: 'preparing',
          'tickets.$[t].status': 'in_progress',
          'tickets.$[t].startedAt': at,
        },
        $push: { timeline: { status: 'preparing', at } },
      },
      [{ 't.stationTypeId': stationTypeId }],
    );
    if (first) return first;
    return this.transition(
      { ...this.scope(ctx, id), status: 'preparing', tickets: ticketQueued },
      { $set: { 'tickets.$[t].status': 'in_progress', 'tickets.$[t].startedAt': at } },
      [{ 't.stationTypeId': stationTypeId }],
    );
  }

  async finishTicket(ctx: StoreContext, id: string, stationTypeId: string, at: Date) {
    return this.transition(
      {
        ...this.scope(ctx, id),
        status: 'preparing',
        tickets: { $elemMatch: { stationTypeId, status: 'in_progress' } },
      },
      { $set: { 'tickets.$[t].status': 'done', 'tickets.$[t].doneAt': at } },
      [{ 't.stationTypeId': stationTypeId }],
    );
  }

  async undoTicket(ctx: StoreContext, id: string, stationTypeId: string, since: Date) {
    return this.transition(
      {
        ...this.scope(ctx, id),
        status: 'preparing', // depois de pronto já não se desfaz
        tickets: { $elemMatch: { stationTypeId, status: 'done', doneAt: { $gte: since } } },
      },
      { $set: { 'tickets.$[t].status': 'in_progress' }, $unset: { 'tickets.$[t].doneAt': 1 } },
      [{ 't.stationTypeId': stationTypeId }],
    );
  }

  async markReady(ctx: StoreContext, id: string, at: Date) {
    return this.transition(
      {
        ...this.scope(ctx, id),
        status: { $in: ['paid', 'preparing'] },
        // Nenhum ticket que não esteja feito. O servidor volta a verificar o que o botão mostra.
        tickets: { $not: { $elemMatch: { status: { $ne: 'done' } } } },
      },
      { $set: { status: 'ready', readyAt: at }, $push: { timeline: { status: 'ready', at } } },
    );
  }

  async markCollected(ctx: StoreContext, id: string, at: Date) {
    return this.transition(
      { ...this.scope(ctx, id), status: 'ready' },
      {
        $set: { status: 'collected', collectedAt: at },
        $push: { timeline: { status: 'collected', at } },
      },
    );
  }

  async listByStatus(ctx: StoreContext, statuses: OrderStatus[], paidSince: Date) {
    // Servido pelo índice { storeId, status, paidAt }: igualdade, igualdade, intervalo.
    const docs = await OrderModel.find({
      storeId: ctx.storeId,
      organizationId: ctx.organizationId,
      status: { $in: statuses },
      paidAt: { $gte: paidSince },
    })
      .sort({ paidAt: 1 })
      .limit(200)
      .lean<StoredOrder[]>();
    return docs.map(toRecord);
  }

  async listAwaitingAtCounter(ctx: StoreContext) {
    const docs = await OrderModel.find({
      storeId: ctx.storeId,
      organizationId: ctx.organizationId,
      status: 'awaiting_payment',
      $or: [{ channel: 'pos' }, { payAtCounter: true }],
    })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean<StoredOrder[]>();
    return docs.map(toRecord);
  }

  async page(
    ctx: StoreContext,
    filter: { status?: OrderStatus | undefined },
    after: CursorPosition | null,
    limit: number,
  ) {
    // Índice { storeId, createdAt: -1, _id: -1 }: o cursor continua onde a página acabou.
    const docs = await OrderModel.find({
      storeId: ctx.storeId,
      organizationId: ctx.organizationId,
      ...(filter.status ? { status: filter.status } : {}),
      ...afterCursor('createdAt', after),
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean<StoredOrder[]>();
    return docs.map(toRecord);
  }

  async cancel(ctx: StoreContext, id: string, at: Date, reason: string) {
    return this.transition(
      {
        ...this.scope(ctx, id),
        // Entregue, expirado ou já anulado: não se anula (um entregue só se reembolsa).
        status: { $in: ['awaiting_payment', 'paid', 'preparing', 'ready'] },
      },
      {
        $set: { status: 'cancelled', cancelledAt: at, cancelReason: reason },
        $push: { timeline: { status: 'cancelled', at } },
      },
    );
  }

  async addRefund(ctx: StoreContext, id: string, amountCents: number, statuses: OrderStatus[]) {
    return this.transition(
      {
        ...this.scope(ctx, id),
        status: { $in: statuses },
        // refundedCents + valor ≤ total, comparado DENTRO do documento: dois reembolsos em
        // paralelo nunca passam o total, porque cada um vê o valor do outro já somado.
        $expr: {
          $lte: [{ $add: [{ $ifNull: ['$refundedCents', 0] }, amountCents] }, '$totalCents'],
        },
      },
      { $inc: { refundedCents: amountCents } },
    );
  }

  async expireOneDue(now: Date) {
    // Servido pelo índice parcial { status, expiresAt } (só os por pagar entram nele).
    return this.transition(
      { status: 'awaiting_payment', expiresAt: { $lte: now } },
      { $set: { status: 'expired' }, $push: { timeline: { status: 'expired', at: now } } },
    );
  }

  async pageForCustomer(userId: string, after: CursorPosition | null, limit: number) {
    // Índice parcial `by_customer` { customerUserId, createdAt: -1, _id: -1 }.
    const docs = await OrderModel.find({
      customerUserId: userId,
      ...afterCursor('createdAt', after),
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean<StoredOrder[]>();
    return docs.map(toRecord);
  }

  async forgetCustomer(userId: string) {
    const res = await OrderModel.updateMany(
      { customerUserId: userId },
      { $unset: { customerUserId: 1, 'customer.email': 1 }, $set: { 'customer.name': '' } },
    );
    return res.modifiedCount;
  }

  async anonymizeGuestsBefore(before: Date) {
    const res = await OrderModel.updateMany(
      {
        'customer.name': { $gt: '' },
        createdAt: { $lt: before },
        customerUserId: { $exists: false },
      },
      { $unset: { 'customer.email': 1 }, $set: { 'customer.name': '' } },
    ).hint('with_personal_data');
    return res.modifiedCount;
  }

  async listForStation(ctx: StoreContext, stationTypeId: string, paidSince: Date) {
    const docs = await OrderModel.find({
      storeId: ctx.storeId,
      organizationId: ctx.organizationId,
      status: { $in: ['paid', 'preparing'] },
      paidAt: { $gte: paidSince },
      'tickets.stationTypeId': stationTypeId,
    })
      .sort({ paidAt: 1 })
      .limit(200)
      .lean<StoredOrder[]>();
    return docs.map(toRecord);
  }

  async stockVolume(ctx: StoreContext, stationTypeId: string, since: Date, recentSince: Date) {
    return OrderModel.aggregate<{
      productId: string;
      name: string;
      recent: number;
      window: number;
    }>([
      {
        // Pagos (ainda na cozinha ou já entregues) na última hora; os anulados não contam.
        $match: {
          storeId: ctx.storeId,
          organizationId: ctx.organizationId,
          status: { $in: ['paid', 'preparing', 'ready', 'collected'] },
          paidAt: { $gte: since },
          'items.stationTypeId': stationTypeId,
        },
      },
      { $unwind: '$items' },
      { $match: { 'items.stationTypeId': stationTypeId, 'items.productionMode': 'ready_stock' } },
      {
        $group: {
          _id: '$items.productId',
          name: { $last: '$items.name' },
          window: { $sum: '$items.quantity' },
          recent: {
            $sum: { $cond: [{ $gte: ['$paidAt', recentSince] }, '$items.quantity', 0] },
          },
        },
      },
      { $sort: { recent: -1, window: -1, name: 1 } },
      { $project: { _id: 0, productId: '$_id', name: 1, recent: 1, window: 1 } },
      // O planeador podia escolher outro índice da loja; este serve o intervalo de `paidAt`.
    ]).option({ hint: QUEUE_INDEX });
  }
}
