import { Type } from 'typebox';
import { Cents, ProductionMode } from './catalog.ts';
import { Uuid } from './common.ts';

/**
 * Ciclo de vida (plano, §5): cinco estados principais e duas saídas.
 * awaiting_payment → paid → preparing → ready → collected; expired e cancelled.
 */
export const OrderStatus = Type.Union([
  Type.Literal('awaiting_payment'),
  Type.Literal('paid'),
  Type.Literal('preparing'),
  Type.Literal('ready'),
  Type.Literal('collected'),
  Type.Literal('expired'),
  Type.Literal('cancelled'),
]);
export type OrderStatus = Type.Static<typeof OrderStatus>;

export const OrderChannel = Type.Union([
  Type.Literal('online'),
  Type.Literal('kiosk'),
  Type.Literal('pos'),
]);
export type OrderChannel = Type.Static<typeof OrderChannel>;

export const Fulfillment = Type.Union([Type.Literal('take_away'), Type.Literal('eat_in')]);
export type Fulfillment = Type.Static<typeof Fulfillment>;

/** O cabeçalho que torna a criação repetível sem duplicar (o quiosque pode repetir após uma falha). */
export const IdempotencyHeaders = Type.Object({
  'idempotency-key': Type.String({ format: 'uuid' }),
});

export const OrderParams = Type.Object({ id: Uuid }, { additionalProperties: false });
export type OrderParams = Type.Static<typeof OrderParams>;

/**
 * O browser envia só ids e quantidades: NUNCA preços. O `expectedTotalCents` é o total
 * que o cliente viu; se o servidor calcular outro (o menu mudou), responde 409.
 */
export const CreateOrder = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          productId: Uuid,
          optionIds: Type.Array(Uuid, { maxItems: 30, uniqueItems: true }),
          quantity: Type.Integer({ minimum: 1, maximum: 20 }),
          notes: Type.Optional(Type.String({ maxLength: 140 })),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 50 },
    ),
    fulfillment: Fulfillment,
    customer: Type.Object(
      {
        name: Type.String({ minLength: 1, maxLength: 60 }),
        email: Type.String({ format: 'email', maxLength: 254 }),
      },
      { additionalProperties: false },
    ),
    expectedTotalCents: Cents,
  },
  { additionalProperties: false },
);
export type CreateOrder = Type.Static<typeof CreateOrder>;

/** Cópia do que estava no menu quando se pediu: se o preço mudar amanhã, o pedido não muda. */
export const OrderItem = Type.Object({
  id: Uuid,
  productId: Uuid,
  name: Type.String(),
  quantity: Type.Integer({ minimum: 1 }),
  unitPriceCents: Cents,
  options: Type.Array(
    Type.Object({ id: Uuid, group: Type.String(), name: Type.String(), priceCents: Cents }),
  ),
  lineTotalCents: Cents,
  notes: Type.Optional(Type.String()),
  productionMode: ProductionMode,
});
export type OrderItem = Type.Static<typeof OrderItem>;

export const Order = Type.Object({
  id: Uuid,
  storeId: Uuid,
  /** O número do dia, ex.: "A-042". */
  number: Type.String(),
  status: OrderStatus,
  channel: OrderChannel,
  fulfillment: Fulfillment,
  items: Type.Array(OrderItem),
  currency: Type.String(),
  totalCents: Cents,
  /** O IVA incluído no total. */
  vatCents: Cents,
  customerName: Type.String(),
  menuVersionId: Uuid,
  createdAt: Type.String({ format: 'date-time' }),
  expiresAt: Type.String({ format: 'date-time' }),
  paidAt: Type.Optional(Type.String({ format: 'date-time' })),
  timeline: Type.Array(
    Type.Object({ status: OrderStatus, at: Type.String({ format: 'date-time' }) }),
  ),
});
export type Order = Type.Static<typeof Order>;

/** O 409 de "o total mudou": o cliente mostra o novo total e confirma. */
export const TotalChanged = Type.Object({
  statusCode: Type.Literal(409),
  error: Type.Literal('Conflict'),
  message: Type.String(),
  requestId: Type.String(),
  totalCents: Cents,
});
export type TotalChanged = Type.Static<typeof TotalChanged>;
