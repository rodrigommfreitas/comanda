import type { OrderChannel } from '@comanda/contract';
import type { TenantContext } from '../../platform/tenancy-context.ts';

/** Count and money of a set of paid orders. */
export interface MoneyRow {
  orders: number;
  grossCents: number;
  refundedCents: number;
}

/** What is aggregated: a range of business days, in one store or the whole organization. */
export interface SalesFilter {
  from: string;
  to: string;
  /** Only this store (the store report, or the chain one filtered). */
  storeId?: string;
  /** Each store's time zone, for each order's LOCAL hour. */
  timezones: ReadonlyMap<string, string>;
}

/** The raw facts, per block. `reporting` adds names and fills in the zeros. */
export interface SalesFacts {
  totals: MoneyRow;
  byStore: (MoneyRow & { storeId: string })[];
  byChannel: (MoneyRow & { channel: OrderChannel })[];
  byHour: { hour: number; orders: number; grossCents: number }[];
  byDay: (MoneyRow & { date: string })[];
  topProducts: { productId: string; name: string; quantity: number; revenueCents: number }[];
  times: {
    storeId: string;
    measured: number;
    /** [median, 90th percentile] in seconds; null if no order had both instants. */
    prep: [number, number] | null;
    collect: [number, number] | null;
  }[];
}

export interface SalesRepository {
  facts(ctx: TenantContext, filter: SalesFilter): Promise<SalesFacts>;
}
