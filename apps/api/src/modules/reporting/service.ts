import {
  MAX_REPORT_DAYS,
  type OrderChannel,
  type OrgReportQuery,
  type ReportSummary,
  type Store,
  type StoreReportQuery,
} from '@comanda/contract';
import { notFound, unprocessable } from '../../platform/errors.ts';
import type { StoreContext, TenantContext } from '../../platform/tenancy-context.ts';
import type { SalesFacts, SalesRepository } from '../orders/index.ts';

export interface ReportingDeps {
  sales: SalesRepository;
  /** From `tenancy`: the organization stores (name and time zone) and the currency. */
  storesOf(ctx: TenantContext): Promise<Store[]>;
  currencyOf(ctx: TenantContext): Promise<string>;
}

const CHANNELS: readonly OrderChannel[] = ['online', 'kiosk', 'pos'];
const DAY_MS = 24 * 60 * 60 * 1000;

/** "2026-02-30" matches the pattern but is not a day: confirmed with a round trip. */
function parseDay(day: string): number | null {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day ? null : ms;
}

/** The days of the range, inclusive, or 422 with the wrong field. */
export function daysOf(from: string, to: string): string[] {
  const start = parseDay(from);
  const end = parseDay(to);
  const problems = [
    ...(start === null
      ? [{ field: 'querystring/from', rule: 'date', message: 'Dia inválido' }]
      : []),
    ...(end === null ? [{ field: 'querystring/to', rule: 'date', message: 'Dia inválido' }] : []),
  ];
  if (start === null || end === null) throw unprocessable('Intervalo inválido', problems);
  if (start > end) {
    throw unprocessable('Intervalo inválido', [
      { field: 'querystring/to', rule: 'range', message: 'O fim é antes do início' },
    ]);
  }
  const count = (end - start) / DAY_MS + 1;
  if (count > MAX_REPORT_DAYS) {
    throw unprocessable('Intervalo grande demais', [
      { field: 'querystring/to', rule: 'range', message: `No máximo ${MAX_REPORT_DAYS} dias` },
    ]);
  }
  return Array.from({ length: count }, (_, i) =>
    new Date(start + i * DAY_MS).toISOString().slice(0, 10),
  );
}

const round = (seconds: number) => Math.round(seconds);

/**
 * The reports (plan, §6): the facts come from `orders` (which owns the collection); here
 * the names are joined, the zeros filled in (every hour, day, channel and store) and the
 * derived values computed (net, average ticket).
 */
export function createReportingService(deps: ReportingDeps) {
  function build(
    facts: SalesFacts,
    stores: Store[],
    currency: string,
    days: string[],
  ): ReportSummary {
    const name = new Map(stores.map((s) => [s.id, s.name]));
    const net = (m: { grossCents: number; refundedCents: number }) =>
      m.grossCents - m.refundedCents;
    const money = (m: { orders: number; grossCents: number; refundedCents: number }) => ({
      orders: m.orders,
      grossCents: m.grossCents,
      refundedCents: m.refundedCents,
      netCents: net(m),
    });
    const zero = { orders: 0, grossCents: 0, refundedCents: 0 };
    const storeRows = new Map(facts.byStore.map((r) => [r.storeId, r]));
    const channelRows = new Map(facts.byChannel.map((r) => [r.channel, r]));
    const hourRows = new Map(facts.byHour.map((r) => [r.hour, r]));
    const dayRows = new Map(facts.byDay.map((r) => [r.date, r]));

    return {
      from: days[0] ?? '',
      to: days.at(-1) ?? '',
      currency,
      totals: {
        ...money(facts.totals),
        averageTicketCents:
          facts.totals.orders === 0 ? 0 : Math.round(facts.totals.grossCents / facts.totals.orders),
      },
      byStore: stores
        .map((s) => ({ storeId: s.id, storeName: s.name, ...money(storeRows.get(s.id) ?? zero) }))
        .sort(
          (a, b) => b.grossCents - a.grossCents || a.storeName.localeCompare(b.storeName, 'pt'),
        ),
      byChannel: CHANNELS.map((channel) => ({
        channel,
        ...money(channelRows.get(channel) ?? zero),
      })),
      byHour: Array.from({ length: 24 }, (_, hour) => ({
        hour,
        orders: hourRows.get(hour)?.orders ?? 0,
        grossCents: hourRows.get(hour)?.grossCents ?? 0,
      })),
      byDay: days.map((date) => {
        const row = dayRows.get(date) ?? zero;
        return { date, orders: row.orders, grossCents: row.grossCents, netCents: net(row) };
      }),
      topProducts: facts.topProducts,
      times: facts.times
        .map((t) => ({
          storeId: t.storeId,
          storeName: name.get(t.storeId) ?? '?',
          measured: t.measured,
          ...(t.prep
            ? { prepMedianSeconds: round(t.prep[0]), prepP90Seconds: round(t.prep[1]) }
            : {}),
          ...(t.collect
            ? { collectMedianSeconds: round(t.collect[0]), collectP90Seconds: round(t.collect[1]) }
            : {}),
        }))
        .sort((a, b) => a.storeName.localeCompare(b.storeName, 'pt')),
    };
  }

  async function report(
    ctx: TenantContext,
    stores: Store[],
    query: { from: string; to: string },
    storeId?: string,
  ) {
    const days = daysOf(query.from, query.to);
    const timezones = new Map(stores.map((s) => [s.id, s.timezone]));
    const facts = await deps.sales.facts(ctx, {
      from: query.from,
      to: query.to,
      timezones,
      ...(storeId !== undefined ? { storeId } : {}),
    });
    return build(facts, stores, await deps.currencyOf(ctx), days);
  }

  return {
    /** A store (`report:store`: manager, owner, analyst). */
    async storeReport(ctx: StoreContext, query: StoreReportQuery): Promise<ReportSummary> {
      const store = (await deps.storesOf(ctx)).find((s) => s.id === ctx.storeId);
      if (!store) throw notFound();
      return report(ctx, [store], query, store.id);
    },

    /** The whole chain, or one of its stores (`report:org`: owner and analyst). */
    async organizationReport(ctx: TenantContext, query: OrgReportQuery): Promise<ReportSummary> {
      const all = await deps.storesOf(ctx);
      if (query.store === undefined) return report(ctx, all, query);
      const store = all.find((s) => s.id === query.store);
      // A store of another organization: 404, like any resource of another tenant.
      if (!store) throw notFound('Loja não encontrada');
      return report(ctx, [store], query, store.id);
    },
  };
}

export type ReportingService = ReturnType<typeof createReportingService>;
