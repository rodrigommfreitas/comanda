'use client';

import { useRef, useState } from 'react';
import type { StoreMenu } from '@comanda/contract';
import { ALLERGEN_LABEL, formatMoney } from '@/lib/format';

type MenuProduct = StoreMenu['categories'][number]['products'][number];

/**
 * Um produto do menu: o cartão é um <button> que abre um <dialog> NATIVO com o detalhe.
 * O <dialog> com showModal() já prende o foco, fecha com Esc e devolve o foco ao botão:
 * nada disso é feito à mão (regra 13).
 *
 * O total aqui é só uma estimativa para o cliente: o servidor recalcula tudo no pedido.
 */
export function ProductCard({ product, currency }: { product: MenuProduct; currency: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [quantity, setQuantity] = useState(1);
  const titleId = `product-${product.id}-title`;

  const optionsTotal = product.optionGroups.reduce(
    (sum, group) =>
      sum +
      group.options
        .filter((o) => selected[group.id]?.includes(o.id))
        .reduce((s, o) => s + o.priceCents, 0),
    0,
  );
  const total = (product.priceCents + optionsTotal) * quantity;

  function toggle(groupId: string, optionId: string, single: boolean, checked: boolean) {
    setSelected((current) => {
      const now = current[groupId] ?? [];
      const next = single
        ? [optionId]
        : checked
          ? [...now, optionId]
          : now.filter((id) => id !== optionId);
      return { ...current, [groupId]: next };
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialogRef.current?.showModal()}
        className="flex w-full flex-col gap-1 rounded-lg border bg-card p-4 text-left hover:bg-accent"
      >
        <span className="flex items-baseline justify-between gap-4">
          <span className="font-medium">{product.name}</span>
          <span className="whitespace-nowrap font-semibold">
            {formatMoney(product.priceCents, currency)}
          </span>
        </span>
        {product.description && (
          <span className="text-sm text-muted-foreground">{product.description}</span>
        )}
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        className="m-auto w-full max-w-lg rounded-xl border bg-background p-0 text-foreground backdrop:bg-black/50"
      >
        <form method="dialog" className="flex flex-col gap-4 p-6">
          <h2 id={titleId} className="text-2xl font-semibold">
            {product.name}
          </h2>
          {product.description && <p className="text-muted-foreground">{product.description}</p>}
          {product.allergens.length > 0 && (
            <p className="text-sm">
              <strong>Alérgenos:</strong>{' '}
              {product.allergens.map((a) => ALLERGEN_LABEL[a]).join(', ')}
            </p>
          )}

          {product.optionGroups.map((group) => {
            const single = group.maxSelect === 1;
            const chosen = selected[group.id] ?? [];
            const full = !single && chosen.length >= group.maxSelect;
            return (
              <fieldset key={group.id} className="flex flex-col gap-2 rounded-md border p-3">
                <legend className="px-1 font-medium">
                  {group.name}{' '}
                  <span className="text-sm font-normal text-muted-foreground">
                    {group.minSelect > 0
                      ? single
                        ? '(escolha 1)'
                        : `(escolha ${group.minSelect} a ${group.maxSelect})`
                      : `(opcional, até ${group.maxSelect})`}
                  </span>
                </legend>
                {group.options.map((option) => {
                  const checked = chosen.includes(option.id);
                  return (
                    <label key={option.id} className="flex items-center gap-2">
                      <input
                        type={single ? 'radio' : 'checkbox'}
                        name={group.id}
                        value={option.id}
                        checked={checked}
                        // Num grupo "até N", as restantes ficam inativas ao chegar a N.
                        disabled={!checked && full}
                        onChange={(e) => toggle(group.id, option.id, single, e.target.checked)}
                      />
                      <span className="flex-1">{option.name}</span>
                      {option.priceCents > 0 && (
                        <span className="text-sm text-muted-foreground">
                          + {formatMoney(option.priceCents, currency)}
                        </span>
                      )}
                    </label>
                  );
                })}
              </fieldset>
            );
          })}

          <label className="flex items-center gap-3">
            Quantidade
            <input
              type="number"
              min={1}
              max={20}
              value={quantity}
              onChange={(e) => setQuantity(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
              className="w-20 rounded-md border border-input bg-background px-2 py-1"
            />
          </label>

          <p className="text-lg">
            Total: <strong>{formatMoney(total, currency)}</strong>
          </p>

          <div className="flex justify-end gap-2">
            {/* Num <form method="dialog">, submeter fecha o <dialog>. O carrinho chega na próxima fatia. */}
            <button type="submit" className="rounded-md border px-4 py-2 hover:bg-accent">
              Fechar
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
