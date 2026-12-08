import { describe, expect, it } from 'vitest';
import type { PricedMenu } from '../src/modules/catalog/index.ts';
import { businessDate, formatOrderNumber } from '../src/modules/orders/numbering.ts';
import { includedVat, priceOrder } from '../src/modules/orders/pricing.ts';

// Fixed, readable ids for the pure-function tests.
const P = '00000000-0000-4000-8000-000000000001';
const SIZE = '00000000-0000-4000-8000-0000000000a1';
const SMALL = '00000000-0000-4000-8000-0000000000b1';
const LARGE = '00000000-0000-4000-8000-0000000000b2';
const EXTRAS = '00000000-0000-4000-8000-0000000000a2';
const BACON = '00000000-0000-4000-8000-0000000000c1';
const CHEESE = '00000000-0000-4000-8000-0000000000c2';

const menu: PricedMenu = {
  organizationId: 'org',
  store: {
    id: 'store',
    organizationId: 'org',
    name: 'Loja',
    slug: 'loja',
    timezone: 'Europe/Lisbon',
    orderPrefix: 'A',
    createdAt: new Date().toISOString(),
  },
  currency: 'EUR',
  versionId: 'v1',
  products: new Map([
    [
      P,
      {
        id: P,
        name: 'Burger',
        priceCents: 650,
        productionMode: 'made_to_order',
        stationTypeId: 'grill',
        soldOut: false,
        enabled: true,
        groups: [
          {
            id: SIZE,
            name: 'Tamanho',
            minSelect: 1,
            maxSelect: 1,
            options: [
              { id: SMALL, name: 'Pequeno', priceCents: 0 },
              { id: LARGE, name: 'Grande', priceCents: 150 },
            ],
          },
          {
            id: EXTRAS,
            name: 'Extras',
            minSelect: 0,
            maxSelect: 1,
            options: [
              { id: BACON, name: 'Bacon', priceCents: 120 },
              { id: CHEESE, name: 'Queijo', priceCents: 80 },
            ],
          },
        ],
      },
    ],
  ]),
};

describe('priceOrder (pure function)', () => {
  it('adds up the product, the options and the quantity', () => {
    const result = priceOrder(menu, [{ productId: P, optionIds: [LARGE, BACON], quantity: 2 }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items[0]).toMatchObject({ unitPriceCents: 920, lineTotalCents: 1840 });
    expect(result.totalCents).toBe(1840);
  });

  it('rejects a "choose 1" group with no choice or with two', () => {
    expect(priceOrder(menu, [{ productId: P, optionIds: [], quantity: 1 }]).ok).toBe(false);
    expect(priceOrder(menu, [{ productId: P, optionIds: [SMALL, LARGE], quantity: 1 }]).ok).toBe(
      false,
    );
  });

  it('rejects an "up to 1" group with two choices', () => {
    const result = priceOrder(menu, [
      { productId: P, optionIds: [SMALL, BACON, CHEESE], quantity: 1 },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]?.rule).toBe('group');
  });

  it('rejects an option from another product, or a product not on the menu', () => {
    const other = '00000000-0000-4000-8000-0000000000ff';
    const wrongOption = priceOrder(menu, [
      { productId: P, optionIds: [SMALL, other], quantity: 1 },
    ]);
    expect(wrongOption.ok || wrongOption.problems.map((p) => p.rule)).toContain('belongs');
    const wrongProduct = priceOrder(menu, [{ productId: other, optionIds: [], quantity: 1 }]);
    expect(wrongProduct.ok || wrongProduct.problems.map((p) => p.rule)).toContain('available');
  });

  it('includes 13% VAT: 11.30 € carries 1.30 € of VAT', () => {
    expect(includedVat(1130)).toBe(130);
    expect(includedVat(0)).toBe(0);
  });
});

describe('daily order numbers', () => {
  it('goes A-001 … A-999, then B-001, and back to A after Z', () => {
    expect(formatOrderNumber('A', 1)).toBe('A-001');
    expect(formatOrderNumber('A', 999)).toBe('A-999');
    expect(formatOrderNumber('A', 1000)).toBe('B-001');
    expect(formatOrderNumber('Z', 1000)).toBe('A-001');
  });

  it('uses the store time zone for the business date', () => {
    // 23:30 in Lisbon on 22 November = 22:30 in the Azores, but already the 23rd in Tokyo.
    const at = new Date('2026-11-22T23:30:00Z');
    expect(businessDate(at, 'Europe/Lisbon')).toBe('2026-11-22');
    expect(businessDate(at, 'Atlantic/Azores')).toBe('2026-11-22');
    expect(businessDate(at, 'Asia/Tokyo')).toBe('2026-11-23');
  });
});
