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
  /** Do `tenancy`: as lojas da organização (nome e fuso) e a moeda. */
  storesOf(ctx: TenantContext): Promise<Store[]>;
  currencyOf(ctx: TenantContext): Promise<string>;
}

const CHANNELS: readonly OrderChannel[] = ['online', 'kiosk', 'pos'];
const DAY_MS = 24 * 60 * 60 * 1000;

/** "2026-02-30" passa no padrão, mas não é um dia: confirma-se com a volta. */
function parseDay(day: string): number | null {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day ? null : ms;
}

/** Os dias do intervalo, inclusive, ou 422 com o campo errado. */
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
 * Os relatórios (plano, §6): os factos vêm do `orders` (que é dono da coleção); aqui
 * juntam-se os nomes, preenchem-se os zeros (cada hora, cada dia, cada canal, cada loja)
 * e calcula-se o que é derivado (líquido, ticket médio).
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
    /** Uma loja (`report:store`: gerente, dono, analista). */
    async storeReport(ctx: StoreContext, query: StoreReportQuery): Promise<ReportSummary> {
      const store = (await deps.storesOf(ctx)).find((s) => s.id === ctx.storeId);
      if (!store) throw notFound();
      return report(ctx, [store], query, store.id);
    },

    /** A cadeia toda, ou uma das suas lojas (`report:org`: dono e analista). */
    async organizationReport(ctx: TenantContext, query: OrgReportQuery): Promise<ReportSummary> {
      const all = await deps.storesOf(ctx);
      if (query.store === undefined) return report(ctx, all, query);
      const store = all.find((s) => s.id === query.store);
      // Uma loja de outra organização: 404, como qualquer recurso de outro inquilino.
      if (!store) throw notFound('Loja não encontrada');
      return report(ctx, [store], query, store.id);
    },
  };
}

export type ReportingService = ReturnType<typeof createReportingService>;
