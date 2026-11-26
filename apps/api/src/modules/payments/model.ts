import mongoose, { Schema } from 'mongoose';

/** Privado ao módulo `payments`. Uma intenção = uma tentativa de pagar um pedido. */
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
    /** A referência do pagamento no fornecedor (Stripe: `payment_intent`), para reembolsar. */
    providerRef: { type: String },
  },
  { timestamps: true, versionKey: false },
);
// Reutilizar a intenção pendente de um pedido em vez de criar outra.
intentSchema.index({ orderId: 1, status: 1 });

/**
 * Cada evento do fornecedor, uma vez: o `_id` É o id do evento do fornecedor, por isso
 * um webhook entregue duas vezes falha no insert e é aplicado uma só vez.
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
 * Um pagamento recebido na caixa (dinheiro, multibanco, MB Way). Não passa por nenhum
 * fornecedor: a pessoa que o registou é a prova, e fica guardada.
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
// Um pedido paga-se uma vez: um segundo registo (dois cliques, duas caixas) falha.
counterPaymentSchema.index({ orderId: 1 }, { unique: true });

/** Cada devolução de dinheiro, parcial ou total, com o motivo e quem a decidiu. */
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
// Os reembolsos de um pedido.
refundSchema.index({ orderId: 1, at: 1 });

export const RefundModel = mongoose.model('Refund', refundSchema);
export const CounterPaymentModel = mongoose.model('CounterPayment', counterPaymentSchema);
export const PaymentIntentModel = mongoose.model('PaymentIntent', intentSchema);
export const PaymentEventModel = mongoose.model('PaymentEvent', paymentEventSchema);
