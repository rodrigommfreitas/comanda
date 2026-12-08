import type { OrderChannel } from '@comanda/contract';
import type { TenantContext } from '../../platform/tenancy-context.ts';
import { OrderModel } from './model.ts';
import type { MoneyRow, SalesFacts, SalesFilter, SalesRepository } from './sales.ts';

/**
 * The report indexes, given with `hint`. MongoDB picks the plan by whichever returns the
 * first ~100 results fastest, and there `{ storeId, createdAt }` won (recent orders come
 * out right away) — but a report reads the WHOLE range, and with it read every order of
 * the store. Measured with `pnpm explain` (docs/indexes.md).
 */
export const STORE_REPORT_INDEX = { storeId: 1, businessDate: 1, number: 1 } as const;
export const ORG_REPORT_INDEX = { organizationId: 1, businessDate: 1 } as const;

/** The three money values, in a `$group`. */
const MONEY = {
  orders: { $sum: 1 },
  grossCents: { $sum: '$totalCents' },
  refundedCents: { $sum: { $ifNull: ['$refundedCents', 0] } },
};

/** Seconds between two instants, or null if one is missing (`$percentile` ignores null). */
const secondsBetween = (start: string, end: string) => ({
  $cond: [
    { $and: [{ $gt: [start, null] }, { $gt: [end, null] }] },
    { $divide: [{ $subtract: [end, start] }, 1000] },
    null,
  ],
});

type Raw = {
  totals: MoneyRow[];
  byStore: (MoneyRow & { _id: string })[];
  byChannel: (MoneyRow & { _id: OrderChannel })[];
  byHour: { _id: number; orders: number; grossCents: number }[];
  byDay: (MoneyRow & { _id: string })[];
  topProducts: { _id: string; name: string; quantity: number; revenueCents: number }[];
  times: {
    _id: string;
    measured: number;
    prep: (number | null)[];
    collect: (number | null)[];
  }[];
};

const pair = (values: (number | null)[]): [number, number] | null => {
  const [p50, p90] = values;
  return typeof p50 === 'number' && typeof p90 === 'number' ? [p50, p90] : null;
};

/**
 * The reports in a single aggregation: `$match` first (through the index), then a `$facet`
 * with one branch per block. The day is the `businessDate` (the store's LOCAL day), so a
 * store in the Azores and another in Lisbon each count their own day.
 *
 * Indexes: for the store, `{ storeId, businessDate, number }` (the unique daily-number one);
 * for the chain, `{ organizationId, businessDate }`. See docs/indexes.md.
 */
export class MongoSalesRepository implements SalesRepository {
  async facts(ctx: TenantContext, filter: SalesFilter): Promise<SalesFacts> {
    // Each order's local hour: a `$switch` with each store's time zone.
    const timezone =
      filter.storeId !== undefined
        ? (filter.timezones.get(filter.storeId) ?? 'UTC')
        : {
            $switch: {
              branches: [...filter.timezones].map(([storeId, tz]) => ({
                case: { $eq: ['$storeId', storeId] },
                then: tz,
              })),
              default: 'UTC',
            },
          };

    const [raw] = await OrderModel.aggregate<Raw>([
      {
        $match: {
          ...(filter.storeId !== undefined
            ? { storeId: filter.storeId }
            : { organizationId: ctx.organizationId }),
          // Always the tenant, even with the store (which already belongs to it: defence in depth).
          organizationId: ctx.organizationId,
          businessDate: { $gte: filter.from, $lte: filter.to },
          paidAt: { $exists: true },
        },
      },
      {
        $facet: {
          totals: [{ $group: { _id: null, ...MONEY } }],
          byStore: [{ $group: { _id: '$storeId', ...MONEY } }],
          byChannel: [{ $group: { _id: '$channel', ...MONEY } }],
          byHour: [
            {
              $group: {
                _id: { $hour: { date: '$paidAt', timezone } },
                orders: { $sum: 1 },
                grossCents: { $sum: '$totalCents' },
              },
            },
          ],
          byDay: [{ $group: { _id: '$businessDate', ...MONEY } }],
          topProducts: [
            // Cancelled orders do not count as sold.
            { $match: { cancelledAt: { $exists: false } } },
            { $unwind: '$items' },
            {
              $group: {
                _id: '$items.productId',
                // The most recent name (the order keeps a copy of each version's name).
                name: { $last: '$items.name' },
                quantity: { $sum: '$items.quantity' },
                revenueCents: { $sum: '$items.lineTotalCents' },
              },
            },
            { $sort: { quantity: -1, revenueCents: -1, _id: 1 } },
            { $limit: 10 },
          ],
          times: [
            { $match: { readyAt: { $exists: true } } },
            {
              $project: {
                storeId: 1,
                prep: secondsBetween('$paidAt', '$readyAt'),
                collect: secondsBetween('$readyAt', '$collectedAt'),
              },
            },
            {
              $group: {
                _id: '$storeId',
                measured: { $sum: 1 },
                // MongoDB 7+: median and 90th percentile in a single pass.
                prep: { $percentile: { input: '$prep', p: [0.5, 0.9], method: 'approximate' } },
                collect: {
                  $percentile: { input: '$collect', p: [0.5, 0.9], method: 'approximate' },
                },
              },
            },
          ],
        },
      },
    ]).option({ hint: filter.storeId !== undefined ? STORE_REPORT_INDEX : ORG_REPORT_INDEX });

    const money = ({ orders, grossCents, refundedCents }: MoneyRow) => ({
      orders,
      grossCents,
      refundedCents,
    });
    return {
      totals: raw?.totals[0]
        ? money(raw.totals[0])
        : { orders: 0, grossCents: 0, refundedCents: 0 },
      byStore: (raw?.byStore ?? []).map((r) => ({ storeId: r._id, ...money(r) })),
      byChannel: (raw?.byChannel ?? []).map((r) => ({ channel: r._id, ...money(r) })),
      byHour: (raw?.byHour ?? []).map((r) => ({
        hour: r._id,
        orders: r.orders,
        grossCents: r.grossCents,
      })),
      byDay: (raw?.byDay ?? []).map((r) => ({ date: r._id, ...money(r) })),
      topProducts: (raw?.topProducts ?? []).map((r) => ({
        productId: r._id,
        name: r.name,
        quantity: r.quantity,
        revenueCents: r.revenueCents,
      })),
      times: (raw?.times ?? []).map((r) => ({
        storeId: r._id,
        measured: r.measured,
        prep: pair(r.prep),
        collect: pair(r.collect),
      })),
    };
  }
}
