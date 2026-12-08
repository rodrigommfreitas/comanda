'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { OrderChannel, ReportSummary, Store } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';
import { download, euros, toCsv } from '@/lib/csv';
import { formatMoney } from '@/lib/format';
import { Bars } from './bars';

type Scope = { kind: 'org'; id: string } | { kind: 'store'; id: string };

const CHANNEL_LABEL: Record<OrderChannel, string> = {
  online: 'Online',
  kiosk: 'Quiosque',
  pos: 'Caixa',
};

const pad = (n: number) => String(n).padStart(2, '0');
/** The LOCAL day of a date ("2026-11-26"), for the <input type="date"> fields. */
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return dayOf(d);
};

/** 394 → "6 min 34 s". */
function duration(seconds: number | undefined): string {
  if (seconds === undefined) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m} min ${s} s` : `${s} s`;
}

/**
 * The reports of a store (manager) or of the chain (owner and analyst): a range of days,
 * headline numbers, bars by hour and by day (with the table next to them), tables per store,
 * channel, product and times, and CSV export. The server decides who can see (403).
 */
export function ReportsScreen({ scope }: { scope: Scope }) {
  const [range, setRange] = useState(() => ({ from: daysAgo(6), to: dayOf(new Date()) }));
  const [store, setStore] = useState('');
  const [stores, setStores] = useState<Store[]>([]);
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (scope.kind !== 'org') return;
    api.listStores(scope.id).then(
      (list) => setStores(list.items),
      () => undefined,
    );
  }, [scope.kind, scope.id]);

  useEffect(() => {
    let cancelled = false;
    const load =
      scope.kind === 'org'
        ? api.orgReport(scope.id, { ...range, ...(store ? { store } : {}) })
        : api.storeReport(scope.id, range);
    load.then(
      (r) => {
        if (cancelled) return;
        setError(null);
        setReport(r);
      },
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [scope.kind, scope.id, range, store]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setRange({ from: String(data.get('from')), to: String(data.get('to')) });
  }

  const money = (cents: number) => formatMoney(cents, report?.currency ?? 'EUR');

  function exportCsv() {
    if (!report) return;
    const rows: (string | number)[][] = [
      ['Relatório', `${report.from} a ${report.to}`],
      [],
      ['Loja', 'Pedidos', 'Bruto (€)', 'Reembolsado (€)', 'Líquido (€)'],
      ...report.byStore.map((s) => [
        s.storeName,
        s.orders,
        euros(s.grossCents),
        euros(s.refundedCents),
        euros(s.netCents),
      ]),
      [],
      ['Canal', 'Pedidos', 'Bruto (€)', 'Líquido (€)'],
      ...report.byChannel.map((c) => [
        CHANNEL_LABEL[c.channel],
        c.orders,
        euros(c.grossCents),
        euros(c.netCents),
      ]),
      [],
      ['Dia', 'Pedidos', 'Bruto (€)', 'Líquido (€)'],
      ...report.byDay.map((d) => [d.date, d.orders, euros(d.grossCents), euros(d.netCents)]),
      [],
      ['Hora', 'Pedidos', 'Bruto (€)'],
      ...report.byHour.map((h) => [`${pad(h.hour)}h`, h.orders, euros(h.grossCents)]),
      [],
      ['Produto', 'Quantidade', 'Receita (€)'],
      ...report.topProducts.map((p) => [p.name, p.quantity, euros(p.revenueCents)]),
    ];
    download(`relatorio-${report.from}-${report.to}.csv`, toCsv(rows));
  }

  return (
    <div className="flex flex-col gap-6">
      <form
        onSubmit={onSubmit}
        className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4"
        aria-label="Intervalo do relatório"
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="report-from" className="text-sm font-medium">
            De
          </label>
          <input
            id="report-from"
            name="from"
            type="date"
            required
            key={`from-${range.from}`}
            defaultValue={range.from}
            className="rounded-md border border-input bg-background px-3 py-1.5"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="report-to" className="text-sm font-medium">
            Até
          </label>
          <input
            id="report-to"
            name="to"
            type="date"
            required
            key={`to-${range.to}`}
            defaultValue={range.to}
            className="rounded-md border border-input bg-background px-3 py-1.5"
          />
        </div>
        <button
          type="submit"
          className="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90"
        >
          Ver
        </button>
        <span className="flex flex-wrap gap-2">
          {[
            ['Hoje', { from: dayOf(new Date()), to: dayOf(new Date()) }],
            ['Últimos 7 dias', { from: daysAgo(6), to: dayOf(new Date()) }],
            ['Últimos 30 dias', { from: daysAgo(29), to: dayOf(new Date()) }],
          ].map(([label, value]) =>
            typeof label === 'string' && typeof value === 'object' ? (
              <button
                key={label}
                type="button"
                onClick={() => setRange(value)}
                className="rounded-md border px-3 py-1.5 text-sm hover:bg-accent"
              >
                {label}
              </button>
            ) : null,
          )}
        </span>
        {scope.kind === 'org' && stores.length > 1 && (
          <div className="flex flex-col gap-1">
            <label htmlFor="report-store" className="text-sm font-medium">
              Loja
            </label>
            <select
              id="report-store"
              value={store}
              onChange={(e) => setStore(e.target.value)}
              className="rounded-md border border-input bg-background px-3 py-1.5"
            >
              <option value="">Todas as lojas</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </form>

      {error && <p role="alert">{error}</p>}
      {!report && !error && <p role="status">A carregar…</p>}
      {report && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-muted-foreground">
              De {report.from} a {report.to}
            </p>
            <button
              type="button"
              onClick={exportCsv}
              className="rounded-md border px-3 py-1.5 text-sm hover:bg-accent"
            >
              Exportar CSV
            </button>
          </div>

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Vendas (bruto)', money(report.totals.grossCents)],
              ['Líquido', money(report.totals.netCents)],
              ['Pedidos', String(report.totals.orders)],
              ['Ticket médio', money(report.totals.averageTicketCents)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border bg-card p-4">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>

          <div className="grid gap-6 md:grid-cols-2">
            <Bars
              title="Pedidos por hora (hora local de cada loja)"
              labelHeading="Hora"
              valueLabel="Pedidos"
              rows={report.byHour.map((h) => ({
                label: `${pad(h.hour)}h`,
                value: h.orders,
                display: String(h.orders),
              }))}
            />
            <Bars
              title="Vendas por dia (bruto)"
              labelHeading="Dia"
              valueLabel="Bruto"
              rows={report.byDay.map((d) => ({
                label: d.date.slice(5),
                value: d.grossCents,
                display: money(d.grossCents),
              }))}
            />
          </div>

          {scope.kind === 'org' && (
            <Table
              title="Por loja"
              head={['Loja', 'Pedidos', 'Bruto', 'Reembolsado', 'Líquido']}
              rows={report.byStore.map((s) => [
                s.storeName,
                String(s.orders),
                money(s.grossCents),
                money(s.refundedCents),
                money(s.netCents),
              ])}
            />
          )}
          <Table
            title="Por canal"
            head={['Canal', 'Pedidos', 'Bruto', 'Reembolsado', 'Líquido']}
            rows={report.byChannel.map((c) => [
              CHANNEL_LABEL[c.channel],
              String(c.orders),
              money(c.grossCents),
              money(c.refundedCents),
              money(c.netCents),
            ])}
          />
          <Table
            title="Produtos mais vendidos"
            head={['Produto', 'Quantidade', 'Receita']}
            rows={report.topProducts.map((p) => [
              p.name,
              String(p.quantity),
              money(p.revenueCents),
            ])}
            empty="Sem vendas neste intervalo."
          />
          <Table
            title="Tempos (mediana e 90% dos pedidos)"
            head={['Loja', 'Medidos', 'Pago → pronto', '90%', 'Pronto → levantado', '90%']}
            rows={report.times.map((t) => [
              t.storeName,
              String(t.measured),
              duration(t.prepMedianSeconds),
              duration(t.prepP90Seconds),
              duration(t.collectMedianSeconds),
              duration(t.collectP90Seconds),
            ])}
            empty="Nenhum pedido chegou a pronto neste intervalo."
          />
        </>
      )}
    </div>
  );
}

function Table({
  title,
  head,
  rows,
  empty,
}: {
  title: string;
  head: string[];
  rows: string[][];
  empty?: string;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr className="border-b">
                {head.map((h, i) => (
                  <th
                    key={`${h}-${i}`}
                    scope="col"
                    className={i === 0 ? 'p-2 text-left' : 'p-2 text-right'}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.join('|')} className="border-b last:border-0">
                  {row.map((cell, i) =>
                    i === 0 ? (
                      <th key={i} scope="row" className="p-2 text-left font-normal">
                        {cell}
                      </th>
                    ) : (
                      <td key={i} className="p-2 text-right tabular-nums">
                        {cell}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
