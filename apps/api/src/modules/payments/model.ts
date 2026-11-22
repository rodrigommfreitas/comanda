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
    status: { type: String, required: true, enum: ['pending', 'succeeded', 'failed'] },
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

export const PaymentIntentModel = mongoose.model('PaymentIntent', intentSchema);
export const PaymentEventModel = mongoose.model('PaymentEvent', paymentEventSchema);
