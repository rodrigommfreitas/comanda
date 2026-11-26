import type { OrderChannel } from '@comanda/contract';
import type { TenantContext } from '../../platform/tenancy-context.ts';
import { OrderModel } from './model.ts';
import type { MoneyRow, SalesFacts, SalesFilter, SalesRepository } from './sales.ts';

/**
 * Os índices dos relatórios, indicados com `hint`. O MongoDB escolhe o plano pelo que
 * dá os primeiros ~100 resultados mais depressa, e aí o `{ storeId, createdAt }` ganhava
 * (os pedidos recentes saem logo) — mas um relatório lê TODO o intervalo, e com ele
 * lia todos os pedidos da loja. Medido com `pnpm explain` (docs/indexes.md).
 */
export const STORE_REPORT_INDEX = { storeId: 1, businessDate: 1, number: 1 } as const;
export const ORG_REPORT_INDEX = { organizationId: 1, businessDate: 1 } as const;

/** Os três valores de dinheiro, num `$group`. */
const MONEY = {
  orders: { $sum: 1 },
  grossCents: { $sum: '$totalCents' },
  refundedCents: { $sum: { $ifNull: ['$refundedCents', 0] } },
};

/** Segundos entre dois instantes, ou null se faltar um (o `$percentile` ignora null). */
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
 * Os relatórios numa só agregação: `$match` primeiro (pelo índice), depois um `$facet`
 * com um ramo por bloco. O dia é o `businessDate` (o dia LOCAL da loja), por isso uma
 * loja nos Açores e outra em Lisboa contam cada uma o seu dia.
 *
 * Índices: na loja, `{ storeId, businessDate, number }` (o único do número do dia);
 * na cadeia, `{ organizationId, businessDate }`. Ver docs/indexes.md.
 */
export class MongoSalesRepository implements SalesRepository {
  async facts(ctx: TenantContext, filter: SalesFilter): Promise<SalesFacts> {
    // A hora local de cada pedido: um `$switch` com o fuso de cada loja.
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
          // Sempre o inquilino, mesmo com a loja (que já é dele: defesa em profundidade).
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
            // Os anulados não contam como vendidos.
            { $match: { cancelledAt: { $exists: false } } },
            { $unwind: '$items' },
            {
              $group: {
                _id: '$items.productId',
                // O nome mais recente (o pedido guarda a cópia do nome de cada versão).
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
                // MongoDB 7+: mediana e percentil 90 numa só passagem.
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
