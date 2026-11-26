import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { orderBody, seedOrg, type SeededOrg } from './helpers/seed.ts';

describe('política da cadeia: os gerentes desativam produtos na sua loja', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Pol');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const toggle = (who: LoggedIn, enabled: boolean, productId = org.catalog.productId) =>
    ctx.app.inject({
      method: 'PUT',
      url: `/api/stores/${org.storeId}/products/${productId}/enabled`,
      headers: who.headers,
      payload: { enabled },
    });
  const setPolicy = (who: LoggedIn, payload: object) =>
    ctx.app.inject({
      method: 'PATCH',
      url: `/api/orgs/${org.orgId}`,
      headers: who.headers,
      payload,
    });
  const availability = (who: LoggedIn) =>
    ctx.app.inject({ url: `/api/stores/${org.storeId}/availability`, headers: who.headers });
  const menu = () => ctx.app.inject({ url: `/api/menus/${org.orgSlug}/centro` });
  const onMenu = async () =>
    (await menu())
      .json()
      .categories.flatMap((c: { products: { id: string }[] }) => c.products)
      .some((p: { id: string }) => p.id === org.catalog.productId);
  const order = () =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/orders`,
      headers: { 'idempotency-key': randomUUID() },
      payload: orderBody(org.catalog),
    });

  it('por omissão, a política é "não": o gerente recebe 403 e nada muda', async () => {
    const got = await ctx.app.inject({ url: `/api/orgs/${org.orgId}`, headers: org.owner.headers });
    expect(got.json().managersCanDisableProducts).toBe(false);

    const view = (await availability(org.storeManager)).json();
    expect(view.canToggle).toBe(false);
    expect(view.products).toContainEqual({
      id: org.catalog.productId,
      name: org.catalog.productName,
    });
    const refused = await toggle(org.storeManager, false);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().message).toContain('política');
    expect(await onMenu()).toBe(true);
  });

  it('a caixa nunca desativa (sem a permissão); só o dono muda a política', async () => {
    expect((await toggle(org.cashier, false)).statusCode).toBe(403);
    expect(
      (await setPolicy(org.storeManager, { managersCanDisableProducts: true })).statusCode,
    ).toBe(403);
    expect((await setPolicy(org.owner, {})).statusCode).toBe(400);
    expect((await setPolicy(org.owner, { slug: 'outro' })).statusCode).toBe(400);
  });

  it('com a política, o gerente desativa: sai do menu, o pedido dá 422, e volta ao ativar', async () => {
    const changed = await setPolicy(org.owner, { managersCanDisableProducts: true });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json().managersCanDisableProducts).toBe(true);
    expect((await availability(org.storeManager)).json().canToggle).toBe(true);

    const handler = vi.fn();
    ctx.bus.subscribe(`menu:${org.storeId}`, handler);
    const etag = String((await menu()).headers.etag);

    const off = await toggle(org.storeManager, false);
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json().disabled).toEqual([org.catalog.productId]);
    expect(await onMenu()).toBe(false);
    expect(String((await menu()).headers.etag)).not.toBe(etag);
    const refused = await order();
    expect(refused.statusCode).toBe(422);
    expect(refused.json().details[0].rule).toBe('available');
    await vi.waitFor(() =>
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'product.availability',
          payload: { productId: org.catalog.productId, soldOut: false, enabled: false },
        }),
      ),
    );

    const on = await toggle(org.storeManager, true);
    expect(on.json().disabled).toEqual([]);
    expect(await onMenu()).toBe(true);
    expect((await order()).statusCode).toBe(201);
  });

  it('fica na auditoria (a política e cada mudança na loja)', async () => {
    const store = await ctx.app.inject({
      url: `/api/stores/${org.storeId}/audit`,
      headers: org.storeManager.headers,
    });
    const actions = store.json().items.map((i: { action: string }) => i.action);
    expect(actions.filter((a: string) => a === 'product.enabled')).toHaveLength(2);
    const orgLog = await ctx.app.inject({
      url: `/api/orgs/${org.orgId}/audit`,
      headers: org.owner.headers,
    });
    expect(orgLog.json().items).toContainEqual(
      expect.objectContaining({
        action: 'org.settings',
        after: expect.objectContaining({ managersCanDisableProducts: true }),
      }),
    );
  });

  it('o dono desativa mesmo sem a política (é ele que a faz)', async () => {
    await setPolicy(org.owner, { managersCanDisableProducts: false });
    expect((await toggle(org.storeManager, false)).statusCode).toBe(403);
    expect((await toggle(org.owner, false)).statusCode).toBe(200);
    expect((await toggle(org.owner, true)).statusCode).toBe(200);
  });

  it('um produto fora do menu da loja → 404', async () => {
    expect((await toggle(org.owner, false, randomUUID())).statusCode).toBe(404);
  });
});
