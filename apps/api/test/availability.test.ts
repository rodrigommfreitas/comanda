import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { pairDevice } from './helpers/devices.ts';
import { orderBody, seedOrg, type SeededOrg } from './helpers/seed.ts';

describe('esgotar produtos', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Esg');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const set = (soldOut: boolean, headers: { cookie: string }, productId = org.catalog.productId) =>
    ctx.app.inject({
      method: 'PUT',
      url: `/api/stores/${org.storeId}/availability/${productId}`,
      headers,
      payload: { soldOut },
    });
  const menu = (headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: 'GET', url: `/api/menus/${org.orgSlug}/centro`, headers });
  const product = (res: Awaited<ReturnType<typeof menu>>) =>
    res.json().categories[0].products.find((p: { id: string }) => p.id === org.catalog.productId);

  it('o caixa esgota: o menu mostra-o, o ETag muda, e o canal menu é avisado', async () => {
    const before = await menu();
    expect(product(before).soldOut).toBe(false);
    const handler = vi.fn();
    ctx.bus.subscribe(`menu:${org.storeId}`, handler);

    expect((await set(true, org.cashier.headers)).json()).toMatchObject({
      soldOut: [org.catalog.productId],
      disabled: [],
      // A caixa esgota, mas não desativa.
      canToggle: false,
    });
    const after = await menu({ 'if-none-match': String(before.headers.etag) });
    expect(after.statusCode).toBe(200); // o ETag antigo já não serve
    expect(product(after).soldOut).toBe(true);
    await vi.waitFor(() =>
      // O evento chega com o seu número na loja (`seq`, para a retoma).
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'product.availability',
          payload: { productId: org.catalog.productId, soldOut: true, enabled: true },
        }),
      ),
    );
  });

  it('um pedido com um produto esgotado → 422; repor volta a deixar pedir', async () => {
    await set(true, org.cashier.headers);
    const order = () =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/stores/${org.storeId}/orders`,
        headers: { 'idempotency-key': randomUUID() },
        payload: orderBody(org.catalog),
      });
    const refused = await order();
    expect(refused.statusCode).toBe(422);
    expect(refused.json().details[0].rule).toBe('sold_out');
    await set(false, org.cashier.headers);
    expect((await order()).statusCode).toBe(201);
  });

  it('um KDS emparelhado pode esgotar; um ecrã de estado não (403)', async () => {
    const kds = await pairDevice(ctx.app, org.owner, org.storeId, 'kds_assembly');
    expect((await set(true, kds.headers)).statusCode).toBe(200);
    expect((await set(false, org.device.headers)).statusCode).toBe(403);
    await set(false, kds.headers);
  });

  it('um produto que não está no menu da loja → 404', async () => {
    expect((await set(true, org.cashier.headers, randomUUID())).statusCode).toBe(404);
  });
});
