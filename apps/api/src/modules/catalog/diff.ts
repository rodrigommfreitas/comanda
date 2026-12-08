import type { FieldChange, MenuDiff, PriceChange, PriceEntry } from '@comanda/contract';
import type { MenuSnapshot } from './repository.ts';

type SnapshotProduct = MenuSnapshot['products'][number];

/** A snapshot with what it is: the draft, a version (the id) or an empty menu. */
export interface LabeledSnapshot {
  label: 'draft' | 'empty' | string;
  snapshot: MenuSnapshot;
}

/** The "before" when nothing has been published yet: everything in the draft shows as new. */
export const EMPTY_SNAPSHOT: MenuSnapshot = {
  categories: [],
  stationTypes: [],
  priceLists: [],
  products: [],
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'pt');

/** The option groups as text: "Size (1–1): Regular, Large; Extras (0–3): Bacon". */
function optionsText(product: SnapshotProduct): string {
  return product.optionGroups
    .map(
      (g) =>
        `${g.name} (${g.minSelect}–${g.maxSelect}): ${g.options.map((o) => o.name).join(', ')}`,
    )
    .join('; ');
}

const priceIn = (prices: PriceEntry[], listId: string) =>
  prices.find((p) => p.priceListId === listId)?.cents;

/**
 * What changes from `from` to `to`, as ready-to-show data. A PURE function (no database
 * and no clock): tested with two hand-written snapshots.
 *
 * Products are compared by id (renaming is not "removing one and adding another"). Prices,
 * per price list: the product's and each option's that exists in either snapshot.
 */
export function diffSnapshots(from: LabeledSnapshot, to: LabeledSnapshot): MenuDiff {
  const a = from.snapshot;
  const b = to.snapshot;
  const categoryName = (snapshot: MenuSnapshot, id: string) =>
    snapshot.categories.find((c) => c.id === id)?.name ?? '?';
  const stationName = (snapshot: MenuSnapshot, id: string | undefined) =>
    id === undefined ? undefined : (snapshot.stationTypes.find((s) => s.id === id)?.name ?? '?');

  // Categories: by id.
  const before = new Map(a.categories.map((c) => [c.id, c]));
  const after = new Map(b.categories.map((c) => [c.id, c]));
  const categories: MenuDiff['categories'] = {
    added: b.categories.filter((c) => !before.has(c.id)).map((c) => c.name),
    removed: a.categories.filter((c) => !after.has(c.id)).map((c) => c.name),
    renamed: b.categories.flatMap((c) => {
      const old = before.get(c.id);
      return old && old.name !== c.name ? [{ from: old.name, to: c.name }] : [];
    }),
  };

  // The price lists of both snapshots (a new list only has prices in `to`).
  const priceLists = new Map([...a.priceLists, ...b.priceLists].map((l) => [l.id, l.name]));

  const oldProducts = new Map(a.products.map((p) => [p.id, p]));
  const newProducts = new Map(b.products.map((p) => [p.id, p]));
  const changed: MenuDiff['products']['changed'] = [];

  for (const next of b.products) {
    const prev = oldProducts.get(next.id);
    if (!prev) continue;
    const fields: FieldChange[] = [];
    const compare = (field: FieldChange['field'], x: string | undefined, y: string | undefined) => {
      if (x !== y)
        fields.push({
          field,
          ...(x !== undefined ? { before: x } : {}),
          ...(y !== undefined ? { after: y } : {}),
        });
    };
    compare('name', prev.name, next.name);
    compare('description', prev.description, next.description);
    compare('category', categoryName(a, prev.categoryId), categoryName(b, next.categoryId));
    compare(
      'allergens',
      [...prev.allergens].sort().join(', '),
      [...next.allergens].sort().join(', '),
    );
    compare('productionMode', prev.productionMode, next.productionMode);
    compare('station', stationName(a, prev.stationTypeId), stationName(b, next.stationTypeId));
    compare('image', prev.imageId, next.imageId);
    compare('options', optionsText(prev), optionsText(next));

    // Prices: the product and each option (by id), in each price list.
    const prices: PriceChange[] = [];
    const priceRows: { item: string; before: PriceEntry[]; after: PriceEntry[] }[] = [
      { item: next.name, before: prev.prices, after: next.prices },
    ];
    const prevOptions = new Map(
      prev.optionGroups.flatMap((g) => g.options.map((o) => [o.id, { group: g.name, option: o }])),
    );
    for (const group of next.optionGroups) {
      for (const option of group.options) {
        priceRows.push({
          item: `${group.name}: ${option.name}`,
          before: prevOptions.get(option.id)?.option.prices ?? [],
          after: option.prices,
        });
      }
    }
    for (const row of priceRows) {
      for (const [listId, listName] of priceLists) {
        const x = priceIn(row.before, listId);
        const y = priceIn(row.after, listId);
        if (x !== y) {
          prices.push({
            item: row.item,
            priceList: listName,
            ...(x !== undefined ? { before: x } : {}),
            ...(y !== undefined ? { after: y } : {}),
          });
        }
      }
    }
    if (fields.length > 0 || prices.length > 0) {
      changed.push({ id: next.id, name: next.name, fields, prices });
    }
  }

  const products: MenuDiff['products'] = {
    added: b.products
      .filter((p) => !oldProducts.has(p.id))
      .map((p) => ({ id: p.id, name: p.name }))
      .sort(byName),
    removed: a.products
      .filter((p) => !newProducts.has(p.id))
      .map((p) => ({ id: p.id, name: p.name }))
      .sort(byName),
    changed: changed.sort(byName),
  };

  return {
    from: from.label,
    to: to.label,
    products,
    categories,
    empty:
      products.added.length + products.removed.length + products.changed.length === 0 &&
      categories.added.length + categories.removed.length + categories.renamed.length === 0,
  };
}
