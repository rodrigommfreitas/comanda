import mongoose, { Schema } from 'mongoose';

/** Private to the `payments` module. An intent = one attempt to pay an order. */
const intentSchema = new Schema(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, required: true },
    storeId: { type: String, required: true },
    orderId: { type: String, required: true },
    orderNumber: { type: String, required: true },
    provider: { type: String, required: true },
    amountCents: { type: Number, required: true },
    currency: { type: String, required: true },
    status: {
      type: String,
      required: true,
      enum: ['pending', 'succeeded', 'failed', 'refunded'],
    },
    /** The payment reference at the provider (Stripe: `payment_intent`), for refunds. */
    providerRef: { type: String },
  },
  { timestamps: true, versionKey: false },
);
// Reuse an order's pending intent instead of creating another.
intentSchema.index({ orderId: 1, status: 1 });

/**
 * Each provider event, once: the `_id` IS the provider's event id, so a webhook
 * delivered twice fails on insert and is applied only once.
 */
const paymentEventSchema = new Schema(
  {
    _id: { type: String, required: true },
    provider: { type: String, required: true },
    type: { type: String, required: true },
    intentId: { type: String, required: true },
    amountCents: { type: Number, required: true },
    currency: { type: String, required: true },
  },
  { timestamps: { createdAt: 'receivedAt', updatedAt: false }, versionKey: false },
);

/**
 * A payment received at the counter (cash, card, MB Way). It goes through no provider:
 * the person who recorded it is the proof, and is stored.
 */
const counterPaymentSchema = new Schema(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, required: true },
    storeId: { type: String, required: true },
    orderId: { type: String, required: true },
    method: { type: String, required: true, enum: ['cash', 'card', 'mbway'] },
    amountCents: { type: Number, required: true },
    tenderedCents: { type: Number },
    changeCents: { type: Number, required: true },
    currency: { type: String, required: true },
    recordedBy: { type: String, required: true },
    recordedAt: { type: Date, required: true },
  },
  { versionKey: false },
);
// An order is paid once: a second record (two clicks, two counters) fails.
counterPaymentSchema.index({ orderId: 1 }, { unique: true });

/** Each money return, partial or full, with the reason and who decided it. */
const refundSchema = new Schema(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, required: true },
    storeId: { type: String, required: true },
    orderId: { type: String, required: true },
    amountCents: { type: Number, required: true },
    currency: { type: String, required: true },
    via: { type: String, required: true, enum: ['provider', 'cash', 'card', 'mbway'] },
    intentId: { type: String },
    reason: { type: String, required: true },
    decidedBy: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { versionKey: false },
);
// An order's refunds.
refundSchema.index({ orderId: 1, at: 1 });

export const RefundModel = mongoose.model('Refund', refundSchema);
export const CounterPaymentModel = mongoose.model('CounterPayment', counterPaymentSchema);
export const PaymentIntentModel = mongoose.model('PaymentIntent', intentSchema);
export const PaymentEventModel = mongoose.model('PaymentEvent', paymentEventSchema);
