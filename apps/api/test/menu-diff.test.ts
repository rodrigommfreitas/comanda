import { describe, expect, it } from 'vitest';
import { diffSnapshots, EMPTY_SNAPSHOT } from '../src/modules/catalog/diff.ts';
import type { MenuSnapshot } from '../src/modules/catalog/repository.ts';

// Fixed ids: the diff matches by id (renaming is not "remove and add").
const CAT = '00000000-0000-4000-8000-000000000001';
const CAT2 = '00000000-0000-4000-8000-000000000002';
const LIST = '00000000-0000-4000-8000-000000000010';
const LIST2 = '00000000-0000-4000-8000-000000000011';
const BURGER = '00000000-0000-4000-8000-000000000100';
const SODA = '00000000-0000-4000-8000-000000000101';
const GROUP = '00000000-0000-4000-8000-000000000200';
const BACON = '00000000-0000-4000-8000-000000000300';

const base: MenuSnapshot = {
  categories: [{ id: CAT, name: 'Hambúrgueres', sortOrder: 0 }],
  stationTypes: [],
  priceLists: [{ id: LIST, name: 'Lisboa' }],
  products: [
    {
      id: BURGER,
      categoryId: CAT,
      name: 'Clássico',
      sortOrder: 0,
      allergens: ['gluten'],
      productionMode: 'no_kitchen',
      prices: [{ priceListId: LIST, cents: 650 }],
      optionGroups: [
        {
          id: GROUP,
          name: 'Extras',
          minSelect: 0,
          maxSelect: 1,
          options: [{ id: BACON, name: 'Bacon', prices: [{ priceListId: LIST, cents: 120 }] }],
        },
      ],
    },
  ],
};

const label = (snapshot: MenuSnapshot, l = 'draft') => ({ label: l, snapshot });

describe('diffSnapshots', () => {
  it('returns an empty diff for two identical snapshots', () => {
    const diff = diffSnapshots(label(base, 'v1'), label(base));
    expect(diff.empty).toBe(true);
    expect(diff.products.changed).toEqual([]);
  });

  it('reports everything as new when nothing is published yet', () => {
    const diff = diffSnapshots({ label: 'empty', snapshot: EMPTY_SNAPSHOT }, label(base));
    expect(diff.from).toBe('empty');
    expect(diff.products.added).toEqual([{ id: BURGER, name: 'Clássico' }]);
    expect(diff.categories.added).toEqual(['Hambúrgueres']);
  });

  it('reports product and option prices per price list, with before and after', () => {
    const next: MenuSnapshot = structuredClone(base);
    const burger = next.products[0];
    if (!burger) throw new Error('fixture');
    burger.prices = [{ priceListId: LIST, cents: 700 }];
    const bacon = burger.optionGroups[0]?.options[0];
    if (!bacon) throw new Error('fixture');
    bacon.prices = [];
    const diff = diffSnapshots(label(base, 'v1'), label(next));
    expect(diff.products.changed).toEqual([
      {
        id: BURGER,
        name: 'Clássico',
        fields: [],
        prices: [
          { item: 'Clássico', priceList: 'Lisboa', before: 650, after: 700 },
          { item: 'Extras: Bacon', priceList: 'Lisboa', before: 120 },
        ],
      },
    ]);
  });

  it('reports prices in a new price list with no "before"', () => {
    const next: MenuSnapshot = structuredClone(base);
    next.priceLists.push({ id: LIST2, name: 'Aeroporto' });
    next.products[0]?.prices.push({ priceListId: LIST2, cents: 800 });
    const prices = diffSnapshots(label(base, 'v1'), label(next)).products.changed[0]?.prices;
    expect(prices).toEqual([{ item: 'Clássico', priceList: 'Aeroporto', after: 800 }]);
  });

  it('reports renames, category, allergen, image and option changes, and removed and added products', () => {
    const next: MenuSnapshot = structuredClone(base);
    next.categories = [
      { id: CAT, name: 'Burgers', sortOrder: 0 },
      { id: CAT2, name: 'Bebidas', sortOrder: 1 },
    ];
    const burger = next.products[0];
    if (!burger) throw new Error('fixture');
    burger.name = 'Clássico XL';
    burger.allergens = ['milk', 'gluten'];
    burger.imageId = '00000000-0000-4000-8000-000000000900';
    burger.optionGroups[0]?.options.push({ id: SODA, name: 'Queijo', prices: [] });
    const diff = diffSnapshots(label(base, 'v1'), label(next));
    expect(diff.categories).toEqual({
      added: ['Bebidas'],
      removed: [],
      renamed: [{ from: 'Hambúrgueres', to: 'Burgers' }],
    });
    const fields = diff.products.changed[0]?.fields.map((f) => f.field);
    expect(fields).toEqual(['name', 'category', 'allergens', 'image', 'options']);
    expect(diff.products.changed[0]?.fields[2]).toEqual({
      field: 'allergens',
      before: 'gluten',
      after: 'gluten, milk',
    });

    const without: MenuSnapshot = { ...structuredClone(base), products: [] };
    expect(diffSnapshots(label(base, 'v1'), label(without)).products.removed).toEqual([
      { id: BURGER, name: 'Clássico' },
    ]);
  });
});
