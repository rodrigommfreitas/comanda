import type { Fulfillment, OrderChannel, OrderItem, OrderStatus } from '@comanda/contract';
import { isDuplicateKeyError } from '../../platform/db/errors.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import { CounterModel, OrderModel } from './model.ts';
import type { NewOrder, OrderRecord, OrderRepository } from './repository.ts';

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
  customer: { name: string; email: string };
  accessTokenHash: string;
  requestHash: string;
  expiresAt: Date;
  paidAt?: Date;
  timeline: { status: OrderStatus; at: Date }[];
  createdAt: Date;
};

function toRecord(doc: StoredOrder): OrderRecord {
  return {
    id: doc._id,
    organizationId: doc.organizationId,
    storeId: doc.storeId,
    number: doc.number,
    status: doc.status,
    channel: doc.channel,
    fulfillment: doc.fulfillment,
    items: doc.items.map((item) => ({
      ...item,
      ...(item.notes ? { notes: item.notes } : {}),
    })),
    currency: doc.currency,
    totalCents: doc.totalCents,
    vatCents: doc.vatCents,
    customerName: doc.customer.name,
    menuVersionId: doc.menuVersionId,
    accessTokenHash: doc.accessTokenHash,
    requestHash: doc.requestHash,
    createdAt: doc.createdAt.toISOString(),
    expiresAt: doc.expiresAt.toISOString(),
    ...(doc.paidAt ? { paidAt: doc.paidAt.toISOString() } : {}),
    timeline: doc.timeline.map((t) => ({ status: t.status, at: t.at.toISOString() })),
  };
}

export class MongoOrderRepository implements OrderRepository {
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
        customer: { name: customerName, email: customerEmail },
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
    await OrderModel.updateOne(
      { _id: id, storeId: ctx.storeId, organizationId: ctx.organizationId },
      { $set: { accessTokenHash: hash } },
    );
  }

  async markPaid(ctx: StoreContext, id: string, at: Date) {
    // O estado de origem está NO FILTRO: se dois webhooks chegarem juntos, só um ganha.
    const doc = await OrderModel.findOneAndUpdate(
      {
        _id: id,
        storeId: ctx.storeId,
        organizationId: ctx.organizationId,
        status: 'awaiting_payment',
      },
      { $set: { status: 'paid', paidAt: at }, $push: { timeline: { status: 'paid', at } } },
      { returnDocument: 'after' },
    ).lean<StoredOrder>();
    return doc ? toRecord(doc) : null;
  }
}
