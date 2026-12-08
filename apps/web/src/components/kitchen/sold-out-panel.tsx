'use client';

import { useCallback, useEffect, useState } from 'react';
import type { StoreMenu } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';

/**
 * Marking products sold out and restocking them from the kitchen. A <details> and native
 * checkboxes: no hand-made focus or keyboard handling. The store's online menu and kiosks
 * update live (`menu` channel).
 */
export function SoldOutPanel({ storeId, refreshKey }: { storeId: string; refreshKey: number }) {
  const [menu, setMenu] = useState<StoreMenu | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api.storeMenu(storeId).then(setMenu, (e: unknown) => setError(errorMessage(e)));
  }, [storeId]);

  // Reads again when a `menu` channel notice arrives (refreshKey changes).
  useEffect(load, [load, refreshKey]);

  async function toggle(productId: string, soldOut: boolean) {
    setError(null);
    // Optimistic: the checkbox changes right away; if the server refuses, the reread restores the real state.
    setMenu(
      (current) =>
        current && {
          ...current,
          categories: current.categories.map((c) => ({
            ...c,
            products: c.products.map((p) => (p.id === productId ? { ...p, soldOut } : p)),
          })),
        },
    );
    try {
      await api.setAvailability(storeId, productId, soldOut);
    } catch (e) {
      setError(errorMessage(e));
    }
    load();
  }

  const products = menu?.categories.flatMap((c) => c.products) ?? [];
  const soldOutCount = products.filter((p) => p.soldOut).length;
  return (
    <details className="mx-4 rounded-lg border p-2">
      <summary className="cursor-pointer font-medium">
        Esgotar produtos{soldOutCount > 0 ? ` (${soldOutCount} esgotados)` : ''}
      </summary>
      {error && <p role="alert">{error}</p>}
      <ul className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-4">
        {products.map((p) => (
          <li key={p.id}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={p.soldOut}
                onChange={(e) => void toggle(p.id, e.target.checked)}
              />
              {p.name}
              {p.soldOut && <span className="text-sm text-danger">esgotado</span>}
            </label>
          </li>
        ))}
      </ul>
    </details>
  );
}
