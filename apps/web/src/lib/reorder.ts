import type { Order, StoreMenu } from '@comanda/contract';
import type { CartLine } from '@/lib/cart';

type MenuProduct = StoreMenu['categories'][number]['products'][number];

export interface Reorder {
  /** What goes back into the cart, with TODAY's prices (display only: the server recalculates). */
  lines: Omit<CartLine, 'key'>[];
  /** What was left out, and why, in a sentence for the customer. */
  skipped: string[];
}

/** The maximum per cart line (the same as `CartLine`). */
const MAX_QUANTITY = 20;

/**
 * "Reorder": the same products, options, quantities and notes, against the store's CURRENT
 * menu. A pure function (no browser, no network): easy to explain and to test.
 *
 * Left out, with a sentence explaining why: a product that left the menu, one that is sold
 * out, and one with options that no longer exist or no longer follow the group rules (e.g.
 * "choose 1" that became "choose 2"). A substitution is never guessed.
 */
export function reorderLines(order: Order, menu: StoreMenu): Reorder {
  const products = new Map<string, MenuProduct>(
    menu.categories.flatMap((c) => c.products.map((p) => [p.id, p] as const)),
  );
  const lines: Reorder['lines'] = [];
  const skipped: string[] = [];

  for (const item of order.items) {
    const product = products.get(item.productId);
    if (!product) {
      skipped.push(`${item.name} já não está no menu.`);
      continue;
    }
    if (product.soldOut) {
      skipped.push(`${product.name} está esgotado.`);
      continue;
    }
    const optionIds = item.options.map((o) => o.id);
    const chosen = product.optionGroups.map((group) => ({
      group,
      options: group.options.filter((o) => optionIds.includes(o.id)),
    }));
    const known = chosen.reduce((n, g) => n + g.options.length, 0);
    const fits = chosen.every(
      ({ group, options }) =>
        options.length >= group.minSelect && options.length <= group.maxSelect,
    );
    if (known !== optionIds.length || !fits) {
      skipped.push(`${product.name}: as opções mudaram. Escolha-as outra vez no menu.`);
      continue;
    }
    const options = chosen.flatMap((g) => g.options);
    lines.push({
      productId: product.id,
      name: product.name,
      optionIds: options.map((o) => o.id),
      optionNames: options.map((o) => o.name),
      quantity: Math.min(item.quantity, MAX_QUANTITY),
      unitCents: product.priceCents + options.reduce((sum, o) => sum + o.priceCents, 0),
      ...(item.notes ? { notes: item.notes.slice(0, 140) } : {}),
    });
  }
  return { lines, skipped };
}
