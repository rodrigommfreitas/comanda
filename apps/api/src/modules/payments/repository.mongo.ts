import type { StoreContext } from '../../platform/tenancy-context.ts';
import {
  CounterPaymentModel,
  PaymentEventModel,
  PaymentIntentModel,
  RefundModel,
} from './model.ts';
import type { ProviderEvent } from './provider.ts';
import type {
  CounterPaymentRecord,
  IntentStatus,
  PaymentIntentRecord,
  PaymentRepository,
  RefundRecord,
} from './repository.ts';

type StoredCounterPayment = Omit<CounterPaymentRecord, 'id' | 'tenderedCents'> & {
  _id: string;
  tenderedCents?: number;
};

type StoredIntent = Omit<PaymentIntentRecord, 'id' | 'providerRef'> & {
  _id: string;
  providerRef?: string;
};

function toIntent({ _id, ...rest }: StoredIntent): PaymentIntentRecord {
  return {
    id: _id,
    organizationId: rest.organizationId,
    storeId: rest.storeId,
    orderId: rest.orderId,
    orderNumber: rest.orderNumber,
    provider: rest.provider,
    amountCents: rest.amountCents,
    currency: rest.currency,
    status: rest.status,
    providerRef: rest.providerRef ?? null,
    createdAt: rest.createdAt,
  };
}

export class MongoPaymentRepository implements PaymentRepository {
  async createIntent(
    ctx: StoreContext,
    intent: Omit<PaymentIntentRecord, 'organizationId' | 'storeId' | 'providerRef' | 'createdAt'>,
  ) {
    const { id, ...rest } = intent;
    const doc = await PaymentIntentModel.create({
      ...rest,
      _id: id,
      organizationId: ctx.organizationId,
      storeId: ctx.storeId,
    });
    return toIntent(doc.toObject<StoredIntent>());
  }

  async findPendingForOrder(ctx: StoreContext, orderId: string) {
    const doc = await PaymentIntentModel.findOne({
      orderId,
      status: 'pending',
      storeId: ctx.storeId,
      organizationId: ctx.organizationId,
    }).lean<StoredIntent>();
    return doc ? toIntent(doc) : null;
  }

  async findIntentById(intentId: string) {
    const doc = await PaymentIntentModel.findById(intentId).lean<StoredIntent>();
    return doc ? toIntent(doc) : null;
  }

  async setIntentStatus(
    ctx: StoreContext,
    intentId: string,
    status: IntentStatus,
    providerRef?: string,
  ) {
    await PaymentIntentModel.updateOne(
      { _id: intentId, storeId: ctx.storeId, organizationId: ctx.organizationId },
      { $set: { status, ...(providerRef ? { providerRef } : {}) } },
    );
  }

  async recordEvent(provider: string, event: ProviderEvent) {
    // With an array, to use the transaction session (AsyncLocalStorage).
    await PaymentEventModel.create([
      {
        _id: event.id,
        provider,
        type: event.type,
        intentId: event.intentId,
        amountCents: event.amountCents,
        currency: event.currency,
      },
    ]);
  }

  async hasEvent(eventId: string) {
    return (await PaymentEventModel.exists({ _id: eventId })) !== null;
  }

  async findSucceededIntent(ctx: StoreContext, orderId: string) {
    const doc = await PaymentIntentModel.findOne({
      orderId,
      status: 'succeeded',
      storeId: ctx.storeId,
      organizationId: ctx.organizationId,
    }).lean<StoredIntent>();
    return doc ? toIntent(doc) : null;
  }

  async findCounterPayment(ctx: StoreContext, orderId: string) {
    const doc = await CounterPaymentModel.findOne({
      orderId,
      storeId: ctx.storeId,
      organizationId: ctx.organizationId,
    }).lean<StoredCounterPayment>();
    if (!doc) return null;
    const { _id, tenderedCents, ...rest } = doc;
    return {
      id: _id,
      orderId: rest.orderId,
      method: rest.method,
      amountCents: rest.amountCents,
      tenderedCents: tenderedCents ?? null,
      changeCents: rest.changeCents,
      currency: rest.currency,
      recordedBy: rest.recordedBy,
      recordedAt: rest.recordedAt,
    };
  }

  async recordRefund(ctx: StoreContext, refund: RefundRecord) {
    const { id, intentId, ...rest } = refund;
    await RefundModel.create([
      {
        ...rest,
        _id: id,
        organizationId: ctx.organizationId,
        storeId: ctx.storeId,
        ...(intentId === null ? {} : { intentId }),
      },
    ]);
  }

  async recordCounterPayment(ctx: StoreContext, payment: CounterPaymentRecord) {
    const { id, tenderedCents, ...rest } = payment;
    // With an array, to use the transaction session (AsyncLocalStorage).
    await CounterPaymentModel.create([
      {
        ...rest,
        _id: id,
        organizationId: ctx.organizationId,
        storeId: ctx.storeId,
        ...(tenderedCents === null ? {} : { tenderedCents }),
      },
    ]);
  }
}
