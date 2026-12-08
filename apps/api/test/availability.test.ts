import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { pairDevice } from './helpers/devices.ts';
import { orderBody, seedOrg, type SeededOrg } from './helpers/seed.ts';

describe('sold-out products', () => {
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

  it('shows a product the cashier marks sold out on the menu, changes the ETag and notifies the menu channel', async () => {
    const before = await menu();
    expect(product(before).soldOut).toBe(false);
    const handler = vi.fn();
    ctx.bus.subscribe(`menu:${org.storeId}`, handler);

    expect((await set(true, org.cashier.headers)).json()).toMatchObject({
      soldOut: [org.catalog.productId],
      disabled: [],
      // The cashier marks it sold out, but does not disable it.
      canToggle: false,
    });
    const after = await menu({ 'if-none-match': String(before.headers.etag) });
    expect(after.statusCode).toBe(200); // the old ETag no longer matches
    expect(product(after).soldOut).toBe(true);
    await vi.waitFor(() =>
      // The event carries its per-store number (`seq`, for resuming).
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'product.availability',
          payload: { productId: org.catalog.productId, soldOut: true, enabled: true },
        }),
      ),
    );
  });

  it('returns 422 for an order with a sold-out product, and accepts it again once restocked', async () => {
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

  it('lets a paired KDS mark sold out, and returns 403 to a status board', async () => {
    const kds = await pairDevice(ctx.app, org.owner, org.storeId, 'kds_assembly');
    expect((await set(true, kds.headers)).statusCode).toBe(200);
    expect((await set(false, org.device.headers)).statusCode).toBe(403);
    await set(false, kds.headers);
  });

  it('returns 404 for a product that is not on the store menu', async () => {
    expect((await set(true, org.cashier.headers, randomUUID())).statusCode).toBe(404);
  });
});
