'use client';

import { useRef, useState, type FormEvent } from 'react';
import type { StoreMenu } from '@comanda/contract';
import { useCart } from '@/lib/cart';
import { formatMoney } from '@/lib/format';
import { allergenLabel, DICTIONARIES, type Lang } from '@/lib/i18n';
import { cn } from '@comanda/ui/lib/utils';
import { ProductImage } from './product-image';

type MenuProduct = StoreMenu['categories'][number]['products'][number];

/**
 * A menu product: the card is a <button> that opens a NATIVE <dialog> with the detail.
 * A <dialog> with showModal() already traps focus, closes with Esc and returns focus to the
 * button: none of it is done by hand (rule 13).
 *
 * The total here is only an estimate for the customer: the server recalculates everything on the order.
 *
 * It serves the online menu, the counter and the kiosk: `cartKey` separates the carts (the
 * counter and the kiosk have their own), `lang` picks the texts and `touch` enlarges the targets (≥ 64 px).
 * `image`: the thumbnail on the right (online), on top (kiosk) or none (counter, where
 * what matters is finding things fast).
 */
export function ProductCard({
  product,
  currency,
  storeId,
  cartKey = storeId,
  lang = 'pt',
  touch = false,
  image = 'thumb',
}: {
  product: MenuProduct;
  currency: string;
  storeId: string;
  cartKey?: string;
  lang?: Lang;
  touch?: boolean;
  image?: 'thumb' | 'top' | 'none';
}) {
  const t = DICTIONARIES[lang];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');
  const { add } = useCart(cartKey);
  const titleId = `product-${product.id}-title`;

  const optionsTotal = product.optionGroups.reduce(
    (sum, group) =>
      sum +
      group.options
        .filter((o) => selected[group.id]?.includes(o.id))
        .reduce((s, o) => s + o.priceCents, 0),
    0,
  );
  const unitCents = product.priceCents + optionsTotal;
  const total = unitCents * quantity;
  // "Choose 1" groups must be chosen before adding (the server checks again).
  const missing = product.optionGroups.filter((g) => (selected[g.id]?.length ?? 0) < g.minSelect);

  function reset() {
    setSelected({});
    setQuantity(1);
    setNotes('');
  }

  function onAdd(event: FormEvent<HTMLFormElement>) {
    // The <form method="dialog"> closes the dialog on its own; here we only save to the cart.
    const native = event.nativeEvent;
    const submitter = 'submitter' in native ? native.submitter : null;
    if (!(submitter instanceof HTMLButtonElement) || submitter.value !== 'add') return;
    const chosen = product.optionGroups.flatMap((g) =>
      g.options.filter((o) => selected[g.id]?.includes(o.id)),
    );
    add({
      productId: product.id,
      name: product.name,
      optionIds: chosen.map((o) => o.id),
      optionNames: chosen.map((o) => o.name),
      quantity,
      unitCents,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
    reset();
  }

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
        data-product-card={product.id}
        // Sold out: the button is disabled (the server would refuse the order anyway, with 422).
        disabled={product.soldOut}
        onClick={() => dialogRef.current?.showModal()}
        className={cn(
          'flex w-full gap-3 rounded-lg border bg-card p-4 text-left hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-card',
          image === 'top' ? 'flex-col' : 'flex-row items-start',
          touch && 'min-h-24 text-lg',
        )}
      >
        {image === 'top' && product.imageId && (
          <ProductImage
            imageId={product.imageId}
            // Two columns from 640 px (the kiosk grid).
            sizes="(min-width: 640px) 50vw, 100vw"
            className="w-full"
          />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-baseline justify-between gap-4">
            <span className="font-medium">{product.name}</span>
            <span className="whitespace-nowrap font-semibold">
              {product.soldOut ? t.soldOut : formatMoney(product.priceCents, currency)}
            </span>
          </span>
          {product.description && (
            <span className="text-sm text-muted-foreground">{product.description}</span>
          )}
        </span>
        {image === 'thumb' && product.imageId && (
          <ProductImage imageId={product.imageId} sizes="112px" className="w-28 shrink-0" />
        )}
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        className={cn(
          'm-auto w-full max-w-lg rounded-xl border bg-background p-0 text-foreground backdrop:bg-black/50',
          touch && 'max-w-2xl text-xl',
        )}
      >
        <form method="dialog" onSubmit={onAdd} className="flex flex-col gap-4 p-6">
          {image !== 'none' && product.imageId && (
            <ProductImage
              imageId={product.imageId}
              sizes={touch ? '672px' : '512px'}
              className="w-full"
            />
          )}
          <h2 id={titleId} className="text-2xl font-semibold">
            {product.name}
          </h2>
          {product.description && <p className="text-muted-foreground">{product.description}</p>}
          {product.allergens.length > 0 && (
            <p className="text-sm">
              <strong>{t.allergens}:</strong>{' '}
              {product.allergens.map((a) => allergenLabel(a, lang)).join(', ')}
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
                        ? t.chooseOne
                        : t.chooseRange(group.minSelect, group.maxSelect)
                      : t.optionalUpTo(group.maxSelect)}
                  </span>
                </legend>
                {group.options.map((option) => {
                  const checked = chosen.includes(option.id);
                  return (
                    <label
                      key={option.id}
                      className={cn('flex items-center gap-2', touch && 'min-h-16 text-lg')}
                    >
                      <input
                        type={single ? 'radio' : 'checkbox'}
                        className={cn(touch && 'size-7')}
                        name={group.id}
                        value={option.id}
                        checked={checked}
                        // In an "up to N" group, the rest become disabled once N is reached.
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
            {t.quantity}
            <input
              type="number"
              min={1}
              max={20}
              value={quantity}
              onChange={(e) => setQuantity(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
              className={cn(
                'w-20 rounded-md border border-input bg-background px-2 py-1',
                touch && 'min-h-16 w-28 text-xl',
              )}
            />
          </label>

          <label className="flex flex-col gap-1 text-sm font-medium">
            {t.notes}
            <input
              type="text"
              maxLength={140}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={cn(
                'rounded-md border border-input bg-background px-3 py-2 text-base font-normal',
                touch && 'min-h-16 text-xl',
              )}
            />
          </label>

          <p className="text-lg">
            {t.total}: <strong>{formatMoney(total, currency)}</strong>
          </p>
          {missing.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {t.missing}: {missing.map((g) => g.name).join(', ')}.
            </p>
          )}

          {/* In a <form method="dialog">, any submit button closes the <dialog>. */}
          <div className="flex justify-end gap-2">
            <button
              type="submit"
              value="close"
              className={cn(
                'rounded-md border px-4 py-2 hover:bg-accent',
                touch && 'min-h-16 px-6',
              )}
            >
              {t.close}
            </button>
            <button
              type="submit"
              value="add"
              disabled={missing.length > 0}
              className={cn(
                'rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50',
                touch && 'min-h-16 px-6 text-lg',
              )}
            >
              {t.add} · {formatMoney(total, currency)}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
