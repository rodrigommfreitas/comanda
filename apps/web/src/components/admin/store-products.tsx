'use client';

import { useEffect, useState } from 'react';
import type { StoreAvailability } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';

/**
 * The products of this store's menu: serve each one or not (plan, §3). Different from
 * "sold out" (a shortage right now, which the counter and the kitchen change): disabled is
 * a store choice, which stays until changed. Only if the chain policy allows it; the server
 * decides (403), and the disabled checkboxes here are only a convenience.
 */
export function StoreProducts({ storeId, storeName }: { storeId: string; storeName: string }) {
  const [view, setView] = useState<StoreAvailability | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.storeAvailability(storeId).then(
      (v) => !cancelled && setView(v),
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  async function toggle(productId: string, enabled: boolean) {
    // Changes right away (optimistic); if the server refuses, it goes back to what it was.
    const before = view;
    if (before) {
      const others = before.disabled.filter((id) => id !== productId);
      setView({ ...before, disabled: enabled ? others : [...others, productId] });
    }
    setSaving(productId);
    setError(null);
    try {
      setView(await api.setProductEnabled(storeId, productId, enabled));
    } catch (e) {
      setView(before);
      setError(errorMessage(e));
    } finally {
      setSaving(null);
    }
  }

  if (error && !view) return <p role="alert">{error}</p>;
  if (!view) return <p role="status">A carregar os produtos…</p>;
  if (view.products.length === 0) {
    return <p className="text-sm text-muted-foreground">Esta loja ainda não tem menu.</p>;
  }

  const disabled = new Set(view.disabled);
  const hintId = `products-hint-${storeId}`;
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={hintId}>
      <legend className="sr-only">Produtos servidos em {storeName}</legend>
      <p id={hintId} className="text-sm text-muted-foreground">
        {view.canToggle
          ? 'Desmarque o que esta loja não serve: sai do menu online, do quiosque e da caixa. Os preços vêm sempre da tabela da loja.'
          : 'A política da cadeia não deixa os gerentes mudarem isto. Fale com o dono da organização.'}
      </p>
      <ul className="flex flex-col gap-1">
        {view.products.map((p) => (
          <li key={p.id}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={!disabled.has(p.id)}
                disabled={!view.canToggle || saving === p.id}
                onChange={(e) => void toggle(p.id, e.currentTarget.checked)}
                className="size-4"
              />
              {p.name}
              {disabled.has(p.id) && (
                <span className="text-sm text-muted-foreground">(não servido)</span>
              )}
            </label>
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
