import { randomUUID } from 'node:crypto';
import type { InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OrderModel } from '../src/modules/orders/model.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { pairDevice, type PairedDevice } from './helpers/devices.ts';
import { seedOrg, type SeededOrg } from './helpers/seed.ts';

const MINUTE = 60 * 1000;

describe('volume view of ready-stock stations', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  /** The fryer: a ready-stock station, with the fries. */
  let fryer: string;
  let fries: string;
  let fryerKds: PairedDevice;

  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Vol');
    const headers = org.owner.headers;
    const base = `/api/orgs/${org.orgId}`;
    const json = async (options: InjectOptions, status: number) => {
      const res = await ctx.app.inject(options);
      expect(res.statusCode, res.body).toBe(status);
      return res.json();
    };
    fryer = (
      await json(
        {
          method: 'POST',
          url: `${base}/station-types`,
          headers,
          payload: { name: 'Fritadeira' },
        },
        201,
      )
    ).id;
    fries = (
      await json(
        {
          method: 'POST',
          url: `${base}/products`,
          headers,
          payload: {
            categoryId: org.catalog.categoryId,
            name: 'Batata frita',
            allergens: [],
            productionMode: 'ready_stock',
            stationTypeId: fryer,
            optionGroups: [],
          },
        },
        201,
      )
    ).id;
    await json(
      {
        method: 'PUT',
        url: `${base}/products/${fries}/prices`,
        headers,
        payload: { prices: [{ priceListId: org.catalog.priceListId, cents: 250 }], options: [] },
      },
      200,
    );
    await json({ method: 'POST', url: `${base}/menu-versions`, headers }, 201);
    fryerKds = await pairDevice(ctx.app, org.owner, org.storeId, 'kds_station', [fryer]);
  });
  afterAll(async () => {
    await ctx.close();
  });

  /** An order paid at the counter: `fries` fries and a burger (which goes to the grill). */
  async function paidOrder(quantity: number) {
    const created = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/pos/orders`,
      headers: { ...org.cashier.headers, 'idempotency-key': randomUUID() },
      payload: {
        items: [
          { productId: fries, optionIds: [], quantity },
          { productId: org.catalog.productId, optionIds: [], quantity: 1 },
        ],
        fulfillment: 'take_away',
        // What the screen showed (the server recalculates and checks): 2.50 € each + 7.50 €.
        expectedTotalCents: 250 * quantity + 750,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const order = created.json<{ id: string; items: { stationTypeId?: string }[] }>();
    const paid = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/counter-payments`,
      headers: org.cashier.headers,
      payload: { method: 'card' },
    });
    expect(paid.statusCode, paid.body).toBe(200);
    return order;
  }
  const volume = (headers: { cookie: string }, station = fryer) =>
    ctx.app.inject({ url: `/api/stores/${org.storeId}/volume?station=${station}`, headers });

  it('keeps the station on the fries item but creates no ticket (they skip the queue)', async () => {
    const order = await paidOrder(1);
    expect(order.items[0]?.stationTypeId).toBe(fryer);
    const queue = await ctx.app.inject({
      url: `/api/stores/${org.storeId}/kitchen?station=${fryer}`,
      headers: org.owner.headers,
    });
    expect(queue.json().items.map((o: { id: string }) => o.id)).not.toContain(order.id);
  });

  it('counts the units paid in the last 10 and 60 minutes, excluding cancelled orders', async () => {
    const before = (await volume(fryerKds.headers)).json();
    const base = before.items[0]?.recent ?? 0;

    const handler = vi.fn();
    ctx.bus.subscribe(`position:${org.storeId}:${fryer}`, handler);
    await paidOrder(3);
    await vi.waitFor(() =>
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'volume.changed', payload: { stationTypeId: fryer } }),
      ),
    );
    const old = await paidOrder(5);
    const cancelled = await paidOrder(7);

    // An order paid 30 minutes ago: counts in the hour, but not in the 10 minutes.
    await OrderModel.collection.updateOne({ _id: old.id } as never, {
      $set: { paidAt: new Date(Date.now() - 30 * MINUTE) },
    });
    const cancel = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${cancelled.id}/transitions`,
      headers: org.storeManager.headers,
      payload: { action: 'cancel', reason: 'Engano' },
    });
    expect(cancel.statusCode, cancel.body).toBe(200);

    const res = await volume(fryerKds.headers);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ stationTypeId: fryer, recentMinutes: 10, windowMinutes: 60 });
    expect(body.items).toEqual([
      { productId: fries, name: 'Batata frita', recent: base + 3, window: base + 3 + 5 },
    ]);
  });

  it('notifies the fryer for a fries-ONLY order (which goes straight to "preparing")', async () => {
    const handler = vi.fn();
    ctx.bus.subscribe(`position:${org.storeId}:${fryer}`, handler);
    const created = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/pos/orders`,
      headers: { ...org.cashier.headers, 'idempotency-key': randomUUID() },
      payload: {
        items: [{ productId: fries, optionIds: [], quantity: 2 }],
        fulfillment: 'take_away',
        expectedTotalCents: 500,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const paid = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${created.json().id}/counter-payments`,
      headers: org.cashier.headers,
      payload: { method: 'card' },
    });
    expect(paid.json().order.status).toBe('preparing');
    await vi.waitFor(() =>
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'volume.changed', payload: { stationTypeId: fryer } }),
      ),
    );
    // Advancing another order (a grill ticket) does not notify the fryer.
    handler.mockClear();
    const other = await paidOrder(1);
    handler.mockClear();
    const start = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${other.id}/tickets/${org.catalog.stationTypeId}/transitions`,
      headers: org.owner.headers,
      payload: { action: 'start' },
    });
    expect(start.statusCode, start.body).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(handler).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'volume.changed' }));
  });

  it('returns an empty list for the grill, which has no stock', async () => {
    const res = await volume(org.owner.headers, org.catalog.stationTypeId);
    expect(res.json().items).toEqual([]);
  });

  it('returns 403 to a KDS of another station and to the cashier, and 404 to another store', async () => {
    const grill = await pairDevice(ctx.app, org.owner, org.storeId, 'kds_station', [
      org.catalog.stationTypeId,
    ]);
    expect((await volume(grill.headers)).statusCode).toBe(403);
    expect((await volume(org.cashier.headers)).statusCode).toBe(403);
    const other = await seedOrg(ctx.app, ctx.modules, 'Outra');
    expect((await volume(other.owner.headers)).statusCode).toBe(404);
  });

  it('returns 422 for a station on a no-kitchen product (stock products accept one)', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/orgs/${org.orgId}/products`,
      headers: org.owner.headers,
      payload: {
        categoryId: org.catalog.categoryId,
        name: 'Água',
        allergens: [],
        productionMode: 'no_kitchen',
        stationTypeId: fryer,
        optionGroups: [],
      },
    });
    expect(res.statusCode).toBe(422);
  });
});
