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
    /**
     * Obrigatório no online (nome e email). No quiosque e na caixa é opcional: o
     * cliente é chamado pelo número.
     */
    customer: Type.Optional(
      Type.Object(
        {
          name: Type.String({ minLength: 1, maxLength: 60 }),
          email: Type.Optional(Type.String({ format: 'email', maxLength: 254 })),
        },
        { additionalProperties: false },
      ),
    ),
    /** Só no quiosque: o cliente paga na caixa, e o pedido entra na fila dela. */
    payAtCounter: Type.Optional(Type.Boolean()),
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
  /**
   * A posição: a que o prepara (por pedido, com ticket), ou a que repõe o stock (stock
   * pronto, sem ticket: conta para a vista de volume).
   */
  stationTypeId: Type.Optional(Uuid),
});
export type OrderItem = Type.Static<typeof OrderItem>;

export const TicketStatus = Type.Union([
  Type.Literal('queued'),
  Type.Literal('in_progress'),
  Type.Literal('done'),
]);
export type TicketStatus = Type.Static<typeof TicketStatus>;

/** A parte do pedido que cabe a UMA posição da cozinha (plano, §5). */
export const Ticket = Type.Object({
  stationTypeId: Uuid,
  status: TicketStatus,
  itemIds: Type.Array(Uuid),
  startedAt: Type.Optional(Type.String({ format: 'date-time' })),
  doneAt: Type.Optional(Type.String({ format: 'date-time' })),
});
export type Ticket = Type.Static<typeof Ticket>;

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
  /** Vazio quando o cliente não deu nome (quiosque, caixa). */
  customerName: Type.String(),
  /** Um pedido do quiosque que se paga na caixa. */
  payAtCounter: Type.Boolean(),
  menuVersionId: Uuid,
  createdAt: Type.String({ format: 'date-time' }),
  expiresAt: Type.String({ format: 'date-time' }),
  paidAt: Type.Optional(Type.String({ format: 'date-time' })),
  readyAt: Type.Optional(Type.String({ format: 'date-time' })),
  /** Quanto já foi devolvido ao cliente (reembolsos parciais, ou o total ao anular). */
  refundedCents: Cents,
  cancelledAt: Type.Optional(Type.String({ format: 'date-time' })),
  cancelReason: Type.Optional(Type.String()),
  /** Um por posição com itens "por pedido". Vazio antes de pago. */
  tickets: Type.Array(Ticket),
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

export const OrderList = Type.Object({ items: Type.Array(Order) });
export type OrderList = Type.Static<typeof OrderList>;

// ------------------------------------------------------------------ cozinha

export const TicketParams = Type.Object(
  { id: Uuid, stationTypeId: Uuid },
  { additionalProperties: false },
);
export type TicketParams = Type.Static<typeof TicketParams>;

/** Avançar um ticket: começar, dar como feito, ou desfazer (até 60 s depois de feito). */
export const TicketTransition = Type.Object(
  { action: Type.Union([Type.Literal('start'), Type.Literal('done'), Type.Literal('undo')]) },
  { additionalProperties: false },
);
export type TicketTransition = Type.Static<typeof TicketTransition>;

/** O motivo de anular ou reembolsar: obrigatório, fica na auditoria. */
export const Reason = Type.String({ minLength: 3, maxLength: 200 });

/**
 * A montagem marca pronto; o balcão entrega; o gerente anula (com motivo). Anular um
 * pedido já pago devolve ao cliente o que ainda não tinha sido devolvido.
 */
export const OrderTransition = Type.Union([
  Type.Object(
    { action: Type.Union([Type.Literal('ready'), Type.Literal('collect')]) },
    { additionalProperties: false },
  ),
  Type.Object({ action: Type.Literal('cancel'), reason: Reason }, { additionalProperties: false }),
]);
export type OrderTransition = Type.Static<typeof OrderTransition>;

export const StationQuery = Type.Object({ station: Uuid }, { additionalProperties: false });

/**
 * A vista de volume de uma posição de stock pronto (as batatas): quantas unidades de cada
 * produto se pediram há pouco, para orientar os lotes (plano, §4.4). Só pedidos pagos, e
 * sem os anulados.
 */
export const StationVolume = Type.Object({
  stationTypeId: Uuid,
  /** A janela curta, em minutos (10): o que guia o próximo lote. */
  recentMinutes: Type.Integer({ minimum: 1 }),
  /** A janela longa, em minutos (60): para comparar com o ritmo da última hora. */
  windowMinutes: Type.Integer({ minimum: 1 }),
  items: Type.Array(
    Type.Object({
      productId: Uuid,
      name: Type.String(),
      /** Unidades na janela curta. */
      recent: Type.Integer({ minimum: 0 }),
      /** Unidades na janela longa (inclui as da curta). */
      window: Type.Integer({ minimum: 0 }),
    }),
  ),
  generatedAt: Type.String({ format: 'date-time' }),
});
export type StationVolume = Type.Static<typeof StationVolume>;

/** O ecrã de estado: SÓ números e estados, nunca nomes nem conteúdos. */
export const BoardEntry = Type.Object({ orderId: Uuid, number: Type.String() });
export const BoardView = Type.Object({
  preparing: Type.Array(BoardEntry),
  ready: Type.Array(BoardEntry),
});
export type BoardView = Type.Static<typeof BoardView>;

// ------------------------------------------------------------------ caixa (POS)

/**
 * Registar na caixa um pagamento recebido. Em dinheiro, o valor entregue é obrigatório
 * (para o troco); no multibanco e no MB Way, o valor é o total do pedido.
 */
export const CounterPayment = Type.Union([
  Type.Object(
    { method: Type.Literal('cash'), amountTenderedCents: Cents },
    { additionalProperties: false },
  ),
  Type.Object(
    { method: Type.Union([Type.Literal('card'), Type.Literal('mbway')]) },
    { additionalProperties: false },
  ),
]);
export type CounterPayment = Type.Static<typeof CounterPayment>;

export const CounterPaymentResult = Type.Object({
  order: Order,
  /** O troco a dar ao cliente (0 fora do dinheiro). */
  changeCents: Cents,
});
export type CounterPaymentResult = Type.Static<typeof CounterPaymentResult>;

/** As duas filas da caixa. */
export const PosView = Type.Object({
  /** Os pedidos da caixa e os do quiosque com "pagar na caixa", por número. */
  awaitingPayment: Type.Array(Order),
  /** Prontos a entregar, o mais antigo primeiro. */
  ready: Type.Array(Order),
});
export type PosView = Type.Static<typeof PosView>;

// ------------------------------------------------------------------ gerente

/** Um reembolso parcial (ex.: faltou um item). O total devolvido nunca passa o total. */
export const CreateRefund = Type.Object(
  { amountCents: Type.Integer({ minimum: 1 }), reason: Reason },
  { additionalProperties: false },
);
export type CreateRefund = Type.Static<typeof CreateRefund>;

/** A lista de pedidos da loja, do mais recente para o mais antigo, por cursor. */
export const OrderListQuery = Type.Object(
  {
    status: Type.Optional(OrderStatus),
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  },
  { additionalProperties: false },
);
export type OrderListQuery = Type.Static<typeof OrderListQuery>;

export const OrderPage = Type.Object({
  items: Type.Array(Order),
  nextCursor: Type.Optional(Type.String()),
});
export type OrderPage = Type.Static<typeof OrderPage>;

/** "Os meus pedidos": os pedidos feitos com a conta, em todas as cadeias. */
export const MyOrdersQuery = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
  },
  { additionalProperties: false },
);
export type MyOrdersQuery = Type.Static<typeof MyOrdersQuery>;

/** Um pedido do histórico, com a loja e a cadeia (nomes e slugs, para "repetir"). */
export const MyOrder = Type.Object({
  order: Order,
  store: Type.Object({ name: Type.String(), slug: Type.String() }),
  organization: Type.Object({ name: Type.String(), slug: Type.String() }),
});
export type MyOrder = Type.Static<typeof MyOrder>;

export const MyOrdersPage = Type.Object({
  items: Type.Array(MyOrder),
  nextCursor: Type.Optional(Type.String()),
});
export type MyOrdersPage = Type.Static<typeof MyOrdersPage>;
