import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Privado ao módulo `orders`. O pedido é um AGREGADO: os itens (com cópia do nome e do
 * preço), o pagamento e a cronologia são lidos juntos, são limitados e só fazem
 * sentido com o pedido. Numa base relacional seriam `order_items` e `order_events`.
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
 * Os tickets vivem DENTRO do pedido: são poucos, só fazem sentido com ele, e a montagem
 * precisa de saber, no mesmo documento, se todos estão feitos. A cozinha avança o seu
 * com um update atómico ao subdocumento (`tickets.$[t]`).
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
      // Vazio no quiosque e na caixa sem nome (o `required` do Mongoose recusaria '').
      name: { type: String, default: '' },
      // Só no online: o quiosque e a caixa chamam pelo número.
      email: { type: String },
    },
    // A conta de quem pediu (online, com sessão). Vem do Principal, nunca do corpo.
    customerUserId: { type: String },
    payAtCounter: { type: Boolean, default: false },
    // SHA-256 do token do cookie de acesso ao pedido (o convidado não tem conta).
    accessTokenHash: { type: String, required: true },
    idempotencyKey: { type: String, required: true },
    // Hash do corpo do pedido: o mesmo Idempotency-Key com outro corpo é um erro.
    requestHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    paidAt: { type: Date },
    readyAt: { type: Date },
    collectedAt: { type: Date },
    // Reembolsos (parciais, ou o que faltava ao anular) e anulação.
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
 * Filas da cozinha, da montagem e do ecrã de estado, e a vista de volume (igualdade,
 * igualdade, intervalo). Exportado para o `hint` da vista de volume.
 */
export const QUEUE_INDEX = { storeId: 1, status: 1, paidAt: 1 } as const;
orderSchema.index(QUEUE_INDEX);
// O número do dia não se repete na loja.
orderSchema.index({ storeId: 1, businessDate: 1, number: 1 }, { unique: true });
// Um pedido repetido (mesmo Idempotency-Key) não é criado duas vezes.
orderSchema.index({ storeId: 1, idempotencyKey: 1 }, { unique: true });
// Relatórios da cadeia: todos os pedidos da organização num intervalo de dias (o da
// loja usa o índice único do número do dia, que já começa por storeId e businessDate).
orderSchema.index({ organizationId: 1, businessDate: 1 });
// "Os meus pedidos" (por cursor). Parcial: só os pedidos feitos com conta entram nele.
orderSchema.index(
  { customerUserId: 1, createdAt: -1, _id: -1 },
  { partialFilterExpression: { customerUserId: { $exists: true } }, name: 'by_customer' },
);
// RGPD: os pedidos de convidados com dados pessoais, pela data, para os anonimizar ao fim
// de 90 dias. Parcial: um pedido anonimizado (nome vazio) sai do índice, que fica pequeno.
orderSchema.index(
  { createdAt: 1 },
  { partialFilterExpression: { 'customer.name': { $gt: '' } }, name: 'with_personal_data' },
);
// Lista da loja com paginação por cursor.
orderSchema.index({ storeId: 1, createdAt: -1, _id: -1 });
// Varrimento dos não pagos que expiraram (worker): só esses entram no índice.
orderSchema.index(
  { status: 1, expiresAt: 1 },
  { partialFilterExpression: { status: 'awaiting_payment' } },
);

/** O número do dia: `_id` = "<storeId>:<dia de negócio>", e um `$inc` atómico. */
const counterSchema = new Schema(
  { _id: { type: String, required: true }, seq: { type: Number, required: true, default: 0 } },
  { versionKey: false },
);

export const OrderModel = mongoose.model('Order', orderSchema);
export const CounterModel = mongoose.model('Counter', counterSchema);
