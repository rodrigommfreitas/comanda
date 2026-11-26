import { describe, expect, it } from 'vitest';
import type { PricedMenu } from '../src/modules/catalog/index.ts';
import { businessDate, formatOrderNumber } from '../src/modules/orders/numbering.ts';
import { includedVat, priceOrder } from '../src/modules/orders/pricing.ts';

// Ids fixos e legíveis para os testes da função pura.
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

describe('priceOrder (função pura)', () => {
  it('soma o produto, as opções e a quantidade', () => {
    const result = priceOrder(menu, [{ productId: P, optionIds: [LARGE, BACON], quantity: 2 }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items[0]).toMatchObject({ unitPriceCents: 920, lineTotalCents: 1840 });
    expect(result.totalCents).toBe(1840);
  });

  it('"escolha 1" sem escolha, ou com duas, é recusado', () => {
    expect(priceOrder(menu, [{ productId: P, optionIds: [], quantity: 1 }]).ok).toBe(false);
    expect(priceOrder(menu, [{ productId: P, optionIds: [SMALL, LARGE], quantity: 1 }]).ok).toBe(
      false,
    );
  });

  it('"até 1" com duas escolhas é recusado', () => {
    const result = priceOrder(menu, [
      { productId: P, optionIds: [SMALL, BACON, CHEESE], quantity: 1 },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]?.rule).toBe('group');
  });

  it('opção que não é do produto, ou produto fora do menu', () => {
    const other = '00000000-0000-4000-8000-0000000000ff';
    const wrongOption = priceOrder(menu, [
      { productId: P, optionIds: [SMALL, other], quantity: 1 },
    ]);
    expect(wrongOption.ok || wrongOption.problems.map((p) => p.rule)).toContain('belongs');
    const wrongProduct = priceOrder(menu, [{ productId: other, optionIds: [], quantity: 1 }]);
    expect(wrongProduct.ok || wrongProduct.problems.map((p) => p.rule)).toContain('available');
  });

  it('IVA incluído a 13%: 11,30 € têm 1,30 € de IVA', () => {
    expect(includedVat(1130)).toBe(130);
    expect(includedVat(0)).toBe(0);
  });
});

describe('numeração do dia', () => {
  it('A-001 … A-999, depois B-001; depois do Z volta ao A', () => {
    expect(formatOrderNumber('A', 1)).toBe('A-001');
    expect(formatOrderNumber('A', 999)).toBe('A-999');
    expect(formatOrderNumber('A', 1000)).toBe('B-001');
    expect(formatOrderNumber('Z', 1000)).toBe('A-001');
  });

  it('o dia de negócio é o do fuso da loja', () => {
    // 23:30 em Lisboa a 22 de novembro = 22:30 nos Açores, mas já 23 em Tóquio.
    const at = new Date('2026-11-22T23:30:00Z');
    expect(businessDate(at, 'Europe/Lisbon')).toBe('2026-11-22');
    expect(businessDate(at, 'Atlantic/Azores')).toBe('2026-11-22');
    expect(businessDate(at, 'Asia/Tokyo')).toBe('2026-11-23');
  });
});
