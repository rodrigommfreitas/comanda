import type { StoreContext } from '../../platform/tenancy-context.ts';
import { CounterPaymentModel, PaymentEventModel, PaymentIntentModel } from './model.ts';
import type { ProviderEvent } from './provider.ts';
import type {
  CounterPaymentRecord,
  IntentStatus,
  PaymentIntentRecord,
  PaymentRepository,
} from './repository.ts';

type StoredIntent = Omit<PaymentIntentRecord, 'id'> & { _id: string };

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
  };
}

export class MongoPaymentRepository implements PaymentRepository {
  async createIntent(
    ctx: StoreContext,
    intent: Omit<PaymentIntentRecord, 'organizationId' | 'storeId'>,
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

  async setIntentStatus(ctx: StoreContext, intentId: string, status: IntentStatus) {
    await PaymentIntentModel.updateOne(
      { _id: intentId, storeId: ctx.storeId, organizationId: ctx.organizationId },
      { $set: { status } },
    );
  }

  async recordEvent(provider: string, event: ProviderEvent) {
    // Com array, para usar a sessão da transação (AsyncLocalStorage).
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

  async recordCounterPayment(ctx: StoreContext, payment: CounterPaymentRecord) {
    const { id, tenderedCents, ...rest } = payment;
    // Com array, para usar a sessão da transação (AsyncLocalStorage).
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
