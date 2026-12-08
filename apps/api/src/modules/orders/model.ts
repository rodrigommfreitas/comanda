import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Private to the `orders` module. The order is an AGGREGATE: the items (with a copy of the
 * name and price), the payment and the timeline are read together, are bounded and only
 * make sense with the order. In a relational database they would be `order_items` and `order_events`.
 */
const optionSchema = new Schema(
  {
    id: { type: String, required: true },
    group: { type: String, required: true },
    name: { type: String, required: true },
    priceCents: { type: Number, required: true },
  },
  { _id: false },
);

const itemSchema = new Schema(
  {
    id: { type: String, required: true },
    productId: { type: String, required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true },
    unitPriceCents: { type: Number, required: true },
    options: { type: [optionSchema], default: [] },
    lineTotalCents: { type: Number, required: true },
    notes: { type: String },
    productionMode: { type: String, required: true },
    stationTypeId: { type: String },
  },
  { _id: false },
);

/**
 * Tickets live INSIDE the order: there are few, they only make sense with it, and assembly
 * needs to know, in the same document, whether they are all done. The kitchen advances its
 * own with an atomic update to the subdocument (`tickets.$[t]`).
 */
const ticketSchema = new Schema(
  {
    stationTypeId: { type: String, required: true },
    status: { type: String, required: true, enum: ['queued', 'in_progress', 'done'] },
    itemIds: { type: [String], default: [] },
    startedAt: { type: Date },
    doneAt: { type: Date },
  },
  { _id: false },
);

const STATUSES = [
  'awaiting_payment',
  'paid',
  'preparing',
  'ready',
  'collected',
  'expired',
  'cancelled',
];

const orderSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    organizationId: { type: String, required: true },
    storeId: { type: String, required: true },
    number: { type: String, required: true },
    businessDate: { type: String, required: true },
    status: { type: String, required: true, enum: STATUSES },
    channel: { type: String, required: true, enum: ['online', 'kiosk', 'pos'] },
    fulfillment: { type: String, required: true, enum: ['take_away', 'eat_in'] },
    items: { type: [itemSchema], default: [] },
    currency: { type: String, required: true },
    totalCents: { type: Number, required: true },
    vatCents: { type: Number, required: true },
    menuVersionId: { type: String, required: true },
    customer: {
      // Empty at the kiosk and at the counter without a name (Mongoose `required` would refuse '').
      name: { type: String, default: '' },
      // Online only: the kiosk and the counter call by number.
      email: { type: String },
    },
    // The account of whoever ordered (online, with a session). It comes from the Principal, never the body.
    customerUserId: { type: String },
    payAtCounter: { type: Boolean, default: false },
    // SHA-256 of the order access cookie token (the guest has no account).
    accessTokenHash: { type: String, required: true },
    idempotencyKey: { type: String, required: true },
    // Hash of the request body: the same Idempotency-Key with another body is an error.
    requestHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    paidAt: { type: Date },
    readyAt: { type: Date },
    collectedAt: { type: Date },
    // Refunds (partial, or what was left on cancelling) and cancellation.
    refundedCents: { type: Number, default: 0 },
    cancelledAt: { type: Date },
    cancelReason: { type: String },
    tickets: { type: [ticketSchema], default: [] },
    timeline: {
      type: [
        new Schema(
          { status: { type: String, required: true }, at: { type: Date, required: true } },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true, versionKey: false },
);
/**
 * Kitchen, assembly and status board queues, and the volume view (equality, equality,
 * range). Exported for the volume view `hint`.
 */
export const QUEUE_INDEX = { storeId: 1, status: 1, paidAt: 1 } as const;
orderSchema.index(QUEUE_INDEX);
// The daily number does not repeat in the store.
orderSchema.index({ storeId: 1, businessDate: 1, number: 1 }, { unique: true });
// A repeated order (same Idempotency-Key) is not created twice.
orderSchema.index({ storeId: 1, idempotencyKey: 1 }, { unique: true });
// Chain reports: every order of the organization in a range of days (the store report
// uses the unique daily-number index, which already starts with storeId and businessDate).
orderSchema.index({ organizationId: 1, businessDate: 1 });
// "My orders" (by cursor). Partial: only orders placed with an account enter it.
orderSchema.index(
  { customerUserId: 1, createdAt: -1, _id: -1 },
  { partialFilterExpression: { customerUserId: { $exists: true } }, name: 'by_customer' },
);
// GDPR: guest orders with personal data, by date, to anonymize them after 90 days.
// Partial: an anonymized order (empty name) leaves the index, which stays small.
orderSchema.index(
  { createdAt: 1 },
  { partialFilterExpression: { 'customer.name': { $gt: '' } }, name: 'with_personal_data' },
);
// Store list with cursor pagination.
orderSchema.index({ storeId: 1, createdAt: -1, _id: -1 });
// Sweeping expired unpaid orders (worker): only those enter the index.
orderSchema.index(
  { status: 1, expiresAt: 1 },
  { partialFilterExpression: { status: 'awaiting_payment' } },
);

/** The daily number: `_id` = "<storeId>:<business date>", with an atomic `$inc`. */
const counterSchema = new Schema(
  { _id: { type: String, required: true }, seq: { type: Number, required: true, default: 0 } },
  { versionKey: false },
);

export const OrderModel = mongoose.model('Order', orderSchema);
export const CounterModel = mongoose.model('Counter', counterSchema);
