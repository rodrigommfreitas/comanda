import { randomUUID } from 'node:crypto';
import type { CreateOrder, ErrorDetail, OrderItem, Ticket } from '@comanda/contract';
import type { PricedMenu } from '../catalog/index.ts';

/** IVA da restauração em Portugal continental, incluído nos preços. Por agora, uma só taxa. */
export const VAT_RATE_PERCENT = 13;

/** A parte do IVA dentro de um total com IVA incluído: total × 13 / 113. */
export function includedVat(totalCents: number, ratePercent = VAT_RATE_PERCENT): number {
  return Math.round((totalCents * ratePercent) / (100 + ratePercent));
}

export type PricingResult =
  { ok: true; items: OrderItem[]; totalCents: number } | { ok: false; problems: ErrorDetail[] };

/**
 * Calcula o pedido a partir do menu ativo da loja. Função PURA (sem base de dados):
 * testa-se sozinha e é a única que sabe somar um pedido.
 *
 * Recusa: produtos que não estão no menu da loja, opções que não são do produto e
 * escolhas fora das regras de cada grupo ("escolha 1", "até 3").
 */
export function priceOrder(menu: PricedMenu, lines: CreateOrder['items']): PricingResult {
  const problems: ErrorDetail[] = [];
  const items: OrderItem[] = [];

  lines.forEach((line, i) => {
    const field = `body/items/${i}`;
    const product = menu.products.get(line.productId);
    // Desativado nesta loja: para o cliente, é como se não existisse.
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
      // Feito por pedido: a posição do ticket. Stock pronto: a posição que o repõe (para a
      // vista de volume; não gera ticket, ver `ticketsFor`).
      ...(product.productionMode !== 'no_kitchen' && product.stationTypeId
        ? { stationTypeId: product.stationTypeId }
        : {}),
    });
  });

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, items, totalCents: items.reduce((sum, item) => sum + item.lineTotalCents, 0) };
}

/**
 * Os tickets de um pedido pago: um por posição, só com os itens "por pedido".
 * Os de stock pronto e sem cozinha não geram ticket: juntam-se na montagem.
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
