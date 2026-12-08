import { Type } from 'typebox';
import { Uuid } from './common.ts';
import { OrderChannel } from './orders.ts';

/** A business date ("2026-11-26"): the store's LOCAL day on which the order was placed. */
const Day = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' });

/** Up to 92 days (a quarter): beyond that is a job for daily summaries. */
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
 * Money of a set of PAID orders: gross (what was charged), refunded (partial refunds and
 * cancellations) and net (gross − refunded).
 */
const Money = {
  orders: Count,
  grossCents: Cents,
  refundedCents: Cents,
  netCents: Cents,
};

/** Seconds (median and 90th percentile). Absent if there were no orders to measure. */
const Duration = Type.Optional(Type.Number({ minimum: 0 }));

export const ReportSummary = Type.Object({
  from: Day,
  to: Day,
  currency: Type.String(),
  totals: Type.Object({ ...Money, averageTicketCents: Cents }),
  byStore: Type.Array(Type.Object({ storeId: Uuid, storeName: Type.String(), ...Money })),
  byChannel: Type.Array(Type.Object({ channel: OrderChannel, ...Money })),
  /** The 24 hours of the day, in each store's LOCAL time (always 24 entries). */
  byHour: Type.Array(
    Type.Object({
      hour: Type.Integer({ minimum: 0, maximum: 23 }),
      orders: Count,
      grossCents: Cents,
    }),
  ),
  /** Every day of the range, even those without orders. */
  byDay: Type.Array(Type.Object({ date: Day, orders: Count, grossCents: Cents, netCents: Cents })),
  /** The 10 best sellers (by quantity), excluding cancelled orders. */
  topProducts: Type.Array(
    Type.Object({
      productId: Uuid,
      name: Type.String(),
      quantity: Count,
      revenueCents: Cents,
    }),
  ),
  /**
   * Per store: from paid to ready (kitchen) and from ready to collected (counter), in seconds.
   * `measured`: how many orders reached "ready" in the range.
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
