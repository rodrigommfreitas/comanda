import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerUser, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedOrg, type SeededOrg } from './helpers/seed.ts';

describe('catalog, prices and published menu', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  let menuManager: LoggedIn;
  let base: string;

  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Cat');
    base = `/api/orgs/${org.orgId}`;
    menuManager = await registerUser(ctx.app, 'Gestora de menu');
    await ctx.modules.tenancy.service.setOrganizationMember(
      { organizationId: org.orgId },
      menuManager.userId,
      'menu_manager',
    );
  });
  afterAll(async () => {
    await ctx.close();
  });

  type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  const call = (
    method: Method,
    url: string,
    who?: LoggedIn,
    payload?: object,
    headers?: Record<string, string>,
  ) =>
    ctx.app.inject({
      method,
      url,
      headers: { ...(who ? who.headers : {}), ...headers },
      ...(payload ? { payload } : {}),
    });

  const burger = (overrides: object = {}) => ({
    categoryId: org.catalog.categoryId,
    name: 'Burger Duplo',
    allergens: ['gluten'],
    productionMode: 'made_to_order',
    stationTypeId: org.catalog.stationTypeId,
    optionGroups: [],
    ...overrides,
  });

  const menuUrl = () => `/api/menus/${org.orgSlug}/centro`;

  describe('permissions', () => {
    it('lets the menu manager edit the catalog and the prices', async () => {
      const created = await call(
        'POST',
        `${base}/products`,
        menuManager,
        burger({ name: 'Do gestor' }),
      );
      expect(created.statusCode).toBe(201);
      const priced = await call(
        'PUT',
        `${base}/products/${created.json().id}/prices`,
        menuManager,
        {
          prices: [{ priceListId: org.catalog.priceListId, cents: 900 }],
          options: [],
        },
      );
      expect(priced.statusCode).toBe(200);
    });

    it('returns 403 when a store manager edits the catalog or the prices', async () => {
      expect((await call('POST', `${base}/products`, org.storeManager, burger())).statusCode).toBe(
        403,
      );
      const prices = await call(
        'PUT',
        `${base}/products/${org.catalog.productId}/prices`,
        org.storeManager,
        {
          prices: [{ priceListId: org.catalog.priceListId, cents: 1 }],
          options: [],
        },
      );
      expect(prices.statusCode).toBe(403);
      const assign = await call('PUT', `/api/stores/${org.storeId}/price-list`, org.storeManager, {
        priceListId: org.catalog.priceListId,
      });
      expect(assign.statusCode).toBe(403);
    });

    it('returns 403 when the cashier publishes, and 401 without a session', async () => {
      expect((await call('POST', `${base}/menu-versions`, org.cashier)).statusCode).toBe(403);
      expect((await call('GET', `${base}/products`)).statusCode).toBe(401);
    });
  });

  describe('product rules (422)', () => {
    const expect422 = async (payload: object, field: string) => {
      const res = await call('POST', `${base}/products`, org.owner, payload);
      expect(res.statusCode, res.body).toBe(422);
      expect(res.json().details.map((d: { field: string }) => d.field)).toContain(field);
    };

    it('rejects a category from another organization or that does not exist', () =>
      expect422(burger({ categoryId: randomUUID() }), 'body/categoryId'));
    it('rejects a made-to-order product without a station', () =>
      expect422(burger({ stationTypeId: undefined }), 'body/stationTypeId'));
    // For ready stock the station is optional (the volume view); no-kitchen products have none.
    it('rejects a no-kitchen product with a station', () =>
      expect422(burger({ productionMode: 'no_kitchen' }), 'body/stationTypeId'));
    it('rejects a ready-stock product with a station that does not exist', () =>
      expect422(
        burger({ productionMode: 'ready_stock', stationTypeId: randomUUID() }),
        'body/stationTypeId',
      ));
    it('rejects minSelect greater than maxSelect', () =>
      expect422(
        burger({
          optionGroups: [
            { name: 'X', minSelect: 2, maxSelect: 1, options: [{ name: 'a' }, { name: 'b' }] },
          ],
        }),
        'body/optionGroups/0/minSelect',
      ));
    it('rejects maxSelect greater than the number of options', () =>
      expect422(
        burger({
          optionGroups: [{ name: 'X', minSelect: 0, maxSelect: 3, options: [{ name: 'a' }] }],
        }),
        'body/optionGroups/0/maxSelect',
      ));

    it('returns 400 for a price in the product body (prices have their own route)', async () => {
      const res = await call('POST', `${base}/products`, org.owner, burger({ prices: [] }));
      expect(res.statusCode).toBe(400);
    });
  });

  describe('editing a product keeps the option prices', () => {
    it('keeps the price of an option with an id, and leaves a new option without a price', async () => {
      const product = (
        await call('GET', `${base}/products/${org.catalog.productId}`, org.owner)
      ).json();
      const res = await call('PUT', `${base}/products/${org.catalog.productId}`, org.owner, {
        categoryId: product.categoryId,
        name: product.name,
        allergens: product.allergens,
        productionMode: product.productionMode,
        stationTypeId: product.stationTypeId,
        optionGroups: [
          {
            id: product.optionGroups[0].id,
            name: 'Extras',
            minSelect: 0,
            maxSelect: 2,
            options: [{ id: org.catalog.optionId, name: 'Bacon' }, { name: 'Ovo' }],
          },
        ],
      });
      expect(res.statusCode, res.body).toBe(200);
      const options = res.json().optionGroups[0].options;
      expect(options[0].prices).toEqual([{ priceListId: org.catalog.priceListId, cents: 120 }]);
      expect(options[1].prices).toEqual([]);
      expect(res.json().prices).toEqual([{ priceListId: org.catalog.priceListId, cents: 750 }]);
    });

    it('returns 422 for an option id that is not from this product', async () => {
      const res = await call('PUT', `${base}/products/${org.catalog.productId}`, org.owner, {
        ...burger({ name: org.catalog.productName }),
        optionGroups: [
          { name: 'X', minSelect: 0, maxSelect: 1, options: [{ id: randomUUID(), name: 'a' }] },
        ],
      });
      expect(res.statusCode).toBe(422);
    });
  });

  describe('prices', () => {
    it('returns 422 for an unknown price list, a repeated one, or an option from another product', async () => {
      const res = await call('PUT', `${base}/products/${org.catalog.productId}/prices`, org.owner, {
        prices: [
          { priceListId: randomUUID(), cents: 100 },
          { priceListId: org.catalog.priceListId, cents: 100 },
          { priceListId: org.catalog.priceListId, cents: 200 },
        ],
        options: [{ optionId: randomUUID(), prices: [] }],
      });
      expect(res.statusCode).toBe(422);
      const rules = res.json().details.map((d: { rule: string }) => d.rule);
      expect(rules).toEqual(expect.arrayContaining(['exists', 'unique']));
    });

    it('returns 400 for negative or fractional cents', async () => {
      const res = await call('PUT', `${base}/products/${org.catalog.productId}/prices`, org.owner, {
        prices: [{ priceListId: org.catalog.priceListId, cents: 7.5 }],
        options: [],
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 422 when assigning another organization’s price list to the store', async () => {
      const other = await seedOrg(ctx.app, ctx.modules, 'Outra');
      const res = await call('PUT', `/api/stores/${org.storeId}/price-list`, org.owner, {
        priceListId: other.catalog.priceListId,
      });
      expect(res.statusCode).toBe(422);
    });
  });

  describe('publishing and reading the menu', () => {
    it('blocks publishing while products lack a price, listing what is missing', async () => {
      const fresh = await seedOrg(ctx.app, ctx.modules, 'Pub');
      const url = `/api/orgs/${fresh.orgId}`;
      await call('POST', `${url}/price-lists`, fresh.owner, { name: 'Aeroporto' });
      const res = await call('POST', `${url}/menu-versions`, fresh.owner);
      expect(res.statusCode).toBe(422);
      expect(res.json().details.length).toBeGreaterThanOrEqual(2); // the product and the option
    });

    it('shows the store price list price on the public menu, without internal data', async () => {
      const res = await call('GET', menuUrl());
      expect(res.statusCode).toBe(200);
      const menu = res.json();
      expect(menu.versionId).toBe(org.catalog.versionId);
      const product = menu.categories[0].products.find(
        (p: { id: string }) => p.id === org.catalog.productId,
      );
      expect(product).toMatchObject({ name: org.catalog.productName, priceCents: 750 });
      expect(product.optionGroups[0].options[0]).toMatchObject({ name: 'Bacon', priceCents: 120 });
      expect(res.body).not.toContain('stationTypeId');
      expect(res.body).not.toContain('priceListId');
    });

    it('does not change the menu when the draft is edited, until publishing', async () => {
      await call('PUT', `${base}/products/${org.catalog.productId}/prices`, org.owner, {
        prices: [{ priceListId: org.catalog.priceListId, cents: 990 }],
        options: [
          {
            optionId: org.catalog.optionId,
            prices: [{ priceListId: org.catalog.priceListId, cents: 150 }],
          },
        ],
      });
      const before = (await call('GET', menuUrl())).json();
      const priceOf = (m: typeof before) =>
        m.categories[0].products.find((p: { id: string }) => p.id === org.catalog.productId)
          .priceCents;
      expect(priceOf(before)).toBe(750);

      // The products created by earlier tests also need a price to publish.
      const drafts = (await call('GET', `${base}/products`, org.owner)).json().items;
      for (const p of drafts) {
        await call('PUT', `${base}/products/${p.id}/prices`, org.owner, {
          prices:
            p.id === org.catalog.productId
              ? [{ priceListId: org.catalog.priceListId, cents: 990 }]
              : [{ priceListId: org.catalog.priceListId, cents: 500 }],
          options: p.optionGroups.flatMap((g: { options: { id: string }[] }) =>
            g.options.map((o) => ({
              optionId: o.id,
              prices: [{ priceListId: org.catalog.priceListId, cents: 150 }],
            })),
          ),
        });
      }
      const published = await call('POST', `${base}/menu-versions`, org.owner);
      expect(published.statusCode, published.body).toBe(201);
      const after = (await call('GET', menuUrl())).json();
      expect(after.versionId).toBe(published.json().id);
      expect(priceOf(after)).toBe(990);

      const versions = (await call('GET', `${base}/menu-versions`, org.owner)).json().items;
      expect(versions[0]).toMatchObject({ id: published.json().id, active: true });
      expect(versions.find((v: { id: string }) => v.id === org.catalog.versionId).active).toBe(
        false,
      );
    });

    it('answers 304 without a body for the same menu (ETag)', async () => {
      const first = await call('GET', menuUrl());
      const etag = first.headers.etag;
      expect(etag).toEqual(expect.any(String));
      expect(first.headers['cache-control']).toBe('public, no-cache');
      const second = await call('GET', menuUrl(), undefined, undefined, {
        'if-none-match': String(etag),
      });
      expect(second.statusCode).toBe(304);
      expect(second.body).toBe('');
    });

    it('returns 404 for a store without a price list or an unknown address', async () => {
      await call('POST', `${base}/stores`, org.owner, { name: 'Sem tabela', slug: 'sem-tabela' });
      expect((await call('GET', `/api/menus/${org.orgSlug}/sem-tabela`)).statusCode).toBe(404);
      expect((await call('GET', `/api/menus/nao-existe/centro`)).statusCode).toBe(404);
    });

    it('notifies the menu channel of every store in the organization on publish', async () => {
      const handler = vi.fn();
      const unsubscribe = ctx.bus.subscribe(`menu:${org.storeId}`, handler);
      const res = await call('POST', `${base}/menu-versions`, org.owner);
      expect(res.statusCode).toBe(201);
      await vi.waitFor(() =>
        expect(handler).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'menu.published',
            payload: { versionId: res.json().id },
          }),
        ),
      );
      unsubscribe();
    });
  });

  describe('deleting what is in use', () => {
    it('returns 409 for a category with products, and 204 once the products are archived', async () => {
      const category = (
        await call('POST', `${base}/categories`, org.owner, { name: 'Temporária' })
      ).json();
      const product = (
        await call('POST', `${base}/products`, org.owner, {
          categoryId: category.id,
          name: 'Água',
          allergens: [],
          productionMode: 'no_kitchen',
          optionGroups: [],
        })
      ).json();
      expect(
        (await call('DELETE', `${base}/categories/${category.id}`, org.owner)).statusCode,
      ).toBe(409);
      expect((await call('DELETE', `${base}/products/${product.id}`, org.owner)).statusCode).toBe(
        204,
      );
      expect(
        (await call('DELETE', `${base}/categories/${category.id}`, org.owner)).statusCode,
      ).toBe(204);
      expect(
        (await call('DELETE', `${base}/categories/${category.id}`, org.owner)).statusCode,
      ).toBe(404);
    });
  });
});
