import type { Order, StoreMenu } from '@comanda/contract';
import type { CartLine } from '@/lib/cart';

type MenuProduct = StoreMenu['categories'][number]['products'][number];

export interface Reorder {
  /** O que volta ao carrinho, com os preços de HOJE (só para mostrar: o servidor recalcula). */
  lines: Omit<CartLine, 'key'>[];
  /** O que ficou de fora, e porquê, numa frase para o cliente. */
  skipped: string[];
}

/** O máximo por linha no carrinho (o mesmo do `CartLine`). */
const MAX_QUANTITY = 20;

/**
 * "Repetir pedido": os mesmos produtos, opções, quantidades e notas, contra o menu ATUAL
 * da loja. Função pura (sem browser nem rede): fácil de explicar e de testar.
 *
 * Fica de fora, com uma frase a explicar: o produto que saiu do menu, o que está esgotado,
 * e o que tem opções que já não existem ou que já não respeitam as regras do grupo (ex.:
 * "escolha 1" que passou a "escolha 2"). Nunca se adivinha uma substituição.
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
