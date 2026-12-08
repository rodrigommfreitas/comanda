import { randomUUID } from 'node:crypto';
import type { CreateOrder, ErrorDetail, OrderItem, Ticket } from '@comanda/contract';
import type { PricedMenu } from '../catalog/index.ts';

/** Restaurant VAT in mainland Portugal, included in prices. A single rate for now. */
export const VAT_RATE_PERCENT = 13;

/** The VAT share inside a VAT-inclusive total: total × 13 / 113. */
export function includedVat(totalCents: number, ratePercent = VAT_RATE_PERCENT): number {
  return Math.round((totalCents * ratePercent) / (100 + ratePercent));
}

export type PricingResult =
  { ok: true; items: OrderItem[]; totalCents: number } | { ok: false; problems: ErrorDetail[] };

/**
 * Prices the order from the store's active menu. A PURE function (no database):
 * tested on its own, and the only one that knows how to add up an order.
 *
 * Refuses: products not on the store menu, options that are not the product's, and
 * choices outside each group's rules ("choose 1", "up to 3").
 */
export function priceOrder(menu: PricedMenu, lines: CreateOrder['items']): PricingResult {
  const problems: ErrorDetail[] = [];
  const items: OrderItem[] = [];

  lines.forEach((line, i) => {
    const field = `body/items/${i}`;
    const product = menu.products.get(line.productId);
    // Disabled in this store: for the customer, it is as if it did not exist.
    if (!product || !product.enabled) {
      problems.push({
        field: `${field}/productId`,
        rule: 'available',
        message: 'Produto indisponível nesta loja',
      });
      return;
    }
    if (product.soldOut) {
      problems.push({
        field: `${field}/productId`,
        rule: 'sold_out',
        message: `"${product.name}" está esgotado`,
      });
      return;
    }

    const groupOf = new Map(
      product.groups.flatMap((g) => g.options.map((o) => [o.id, g] as const)),
    );
    const chosen = line.optionIds.flatMap((id) => {
      const group = groupOf.get(id);
      if (!group) {
        problems.push({
          field: `${field}/optionIds`,
          rule: 'belongs',
          message: `A opção ${id} não pertence a "${product.name}"`,
        });
        return [];
      }
      const option = group.options.find((o) => o.id === id);
      return option ? [{ group, option }] : [];
    });

    for (const group of product.groups) {
      const count = chosen.filter((c) => c.group.id === group.id).length;
      if (count < group.minSelect || count > group.maxSelect) {
        const rule =
          group.minSelect === group.maxSelect
            ? `escolha ${group.minSelect}`
            : `escolha entre ${group.minSelect} e ${group.maxSelect}`;
        problems.push({
          field: `${field}/optionIds`,
          rule: 'group',
          message: `"${product.name}" / "${group.name}": ${rule}`,
        });
      }
    }

    const unitPriceCents =
      product.priceCents + chosen.reduce((sum, c) => sum + c.option.priceCents, 0);
    items.push({
      id: randomUUID(),
      productId: product.id,
      name: product.name,
      quantity: line.quantity,
      unitPriceCents,
      options: chosen.map((c) => ({
        id: c.option.id,
        group: c.group.name,
        name: c.option.name,
        priceCents: c.option.priceCents,
      })),
      lineTotalCents: unitPriceCents * line.quantity,
      ...(line.notes?.trim() ? { notes: line.notes.trim() } : {}),
      productionMode: product.productionMode,
      // Made to order: the ticket station. Ready stock: the station that restocks it (for the
      // volume view; it creates no ticket, see `ticketsFor`).
      ...(product.productionMode !== 'no_kitchen' && product.stationTypeId
        ? { stationTypeId: product.stationTypeId }
        : {}),
    });
  });

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, items, totalCents: items.reduce((sum, item) => sum + item.lineTotalCents, 0) };
}

/**
 * A paid order's tickets: one per station, only with the "made to order" items.
 * Ready-stock and no-kitchen items create no ticket: they are gathered at assembly.
 */
export function ticketsFor(items: OrderItem[]): Ticket[] {
  const byStation = new Map<string, string[]>();
  for (const item of items) {
    if (item.productionMode !== 'made_to_order' || !item.stationTypeId) continue;
    byStation.set(item.stationTypeId, [...(byStation.get(item.stationTypeId) ?? []), item.id]);
  }
  return [...byStation].map(([stationTypeId, itemIds]) => ({
    stationTypeId,
    status: 'queued',
    itemIds,
  }));
}
