import { Value } from 'typebox/value';
import { StoreMenu } from '@comanda/contract';

/**
 * Pedidos feitos pelo SERVIDOR do Next (server components). Não passam pelo browser
 * nem pelo Caddy: vão diretamente à API pela rede interna.
 */
const API_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';

/** O menu público de uma loja, ou null se a loja não existir ou ainda não tiver menu. */
export async function fetchStoreMenu(
  orgSlug: string,
  storeSlug: string,
): Promise<StoreMenu | null> {
  const url = `${API_URL}/api/menus/${encodeURIComponent(orgSlug)}/${encodeURIComponent(storeSlug)}`;
  // Sem cache no Next por agora: o ETag da API já evita trabalho. A revalidação
  // por `menu.published` chega com o SSE.
  const res = await fetch(url, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Menu indisponível (HTTP ${res.status})`);
  const data: unknown = await res.json();
  if (!Value.Check(StoreMenu, data)) throw new Error('O menu não respeita o contrato');
  return data;
}
