import { Value } from 'typebox/value';
import { StoreMenu } from '@comanda/contract';

/**
 * Requests made by the Next SERVER (server components). They do not go through the
 * browser or Caddy: they go straight to the API over the internal network.
 */
const API_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';

/** A store's public menu, or null if the store does not exist or has no menu yet. */
export async function fetchStoreMenu(
  orgSlug: string,
  storeSlug: string,
): Promise<StoreMenu | null> {
  const url = `${API_URL}/api/menus/${encodeURIComponent(orgSlug)}/${encodeURIComponent(storeSlug)}`;
  // No Next cache for now: the API ETag already saves the work. Revalidation by
  // `menu.published` happens over SSE.
  const res = await fetch(url, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Menu indisponível (HTTP ${res.status})`);
  const data: unknown = await res.json();
  if (!Value.Check(StoreMenu, data)) throw new Error('O menu não respeita o contrato');
  return data;
}
