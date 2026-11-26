import type { OrderChannel } from '@comanda/contract';
import type { TenantContext } from '../../platform/tenancy-context.ts';

/** Contagem e dinheiro de um conjunto de pedidos pagos. */
export interface MoneyRow {
  orders: number;
  grossCents: number;
  refundedCents: number;
}

/** O que se agrega: um intervalo de dias de negócio, numa loja ou em toda a organização. */
export interface SalesFilter {
  from: string;
  to: string;
  /** Só esta loja (relatório da loja, ou o da cadeia filtrado). */
  storeId?: string;
  /** O fuso de cada loja, para a hora LOCAL de cada pedido. */
  timezones: ReadonlyMap<string, string>;
}

/** Os factos em bruto, por bloco. O `reporting` junta-lhes nomes e preenche os zeros. */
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
    /** [mediana, percentil 90] em segundos; null se nenhum pedido tinha os dois instantes. */
    prep: [number, number] | null;
    collect: [number, number] | null;
  }[];
}

export interface SalesRepository {
  facts(ctx: TenantContext, filter: SalesFilter): Promise<SalesFacts>;
}
