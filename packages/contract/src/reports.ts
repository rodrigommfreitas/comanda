import { Type } from 'typebox';
import { Uuid } from './common.ts';
import { OrderChannel } from './orders.ts';

/** Um dia de negócio ("2026-11-26"): o dia LOCAL da loja em que o pedido foi feito. */
const Day = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' });

/** Até 92 dias (um trimestre): mais do que isso é trabalho para resumos diários. */
export const MAX_REPORT_DAYS = 92;

export const StoreReportQuery = Type.Object(
  { from: Day, to: Day },
  { additionalProperties: false },
);
export type StoreReportQuery = Type.Static<typeof StoreReportQuery>;

export const OrgReportQuery = Type.Object(
  { from: Day, to: Day, store: Type.Optional(Uuid) },
  { additionalProperties: false },
);
export type OrgReportQuery = Type.Static<typeof OrgReportQuery>;

const Count = Type.Integer({ minimum: 0 });
const Cents = Type.Integer();

/**
 * Dinheiro de um conjunto de pedidos PAGOS: bruto (o que se cobrou), reembolsado
 * (reembolsos parciais e anulações) e líquido (bruto − reembolsado).
 */
const Money = {
  orders: Count,
  grossCents: Cents,
  refundedCents: Cents,
  netCents: Cents,
};

/** Segundos (mediana e percentil 90). Ausente se não houve pedidos para medir. */
const Duration = Type.Optional(Type.Number({ minimum: 0 }));

export const ReportSummary = Type.Object({
  from: Day,
  to: Day,
  currency: Type.String(),
  totals: Type.Object({ ...Money, averageTicketCents: Cents }),
  byStore: Type.Array(Type.Object({ storeId: Uuid, storeName: Type.String(), ...Money })),
  byChannel: Type.Array(Type.Object({ channel: OrderChannel, ...Money })),
  /** As 24 horas do dia, na hora LOCAL de cada loja (sempre 24 entradas). */
  byHour: Type.Array(
    Type.Object({
      hour: Type.Integer({ minimum: 0, maximum: 23 }),
      orders: Count,
      grossCents: Cents,
    }),
  ),
  /** Cada dia do intervalo, mesmo os sem pedidos. */
  byDay: Type.Array(Type.Object({ date: Day, orders: Count, grossCents: Cents, netCents: Cents })),
  /** Os 10 mais vendidos (por quantidade), sem os pedidos anulados. */
  topProducts: Type.Array(
    Type.Object({
      productId: Uuid,
      name: Type.String(),
      quantity: Count,
      revenueCents: Cents,
    }),
  ),
  /**
   * Por loja: de pago a pronto (cozinha) e de pronto a levantado (balcão), em segundos.
   * `measured`: quantos pedidos chegaram a "pronto" no intervalo.
   */
  times: Type.Array(
    Type.Object({
      storeId: Uuid,
      storeName: Type.String(),
      measured: Count,
      prepMedianSeconds: Duration,
      prepP90Seconds: Duration,
      collectMedianSeconds: Duration,
      collectP90Seconds: Duration,
    }),
  ),
});
export type ReportSummary = Type.Static<typeof ReportSummary>;
