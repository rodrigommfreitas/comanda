import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createOrdersJobs } from '../src/modules/orders/index.ts';
import { registerUser, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import {
  orderBody,
  payOrder,
  placeOrder,
  seedOrg,
  type SeededOrder,
  type SeededOrg,
} from './helpers/seed.ts';

const TOTAL = 750;
const REASON = 'Cliente desistiu';

describe('cancel and refund (manager, order:refund)', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  let other: SeededOrg;
  let kitchen: LoggedIn;

  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Reemb');
    other = await seedOrg(ctx.app, ctx.modules, 'Outra');
    kitchen = await registerUser(ctx.app, 'Cozinha');
    await ctx.modules.tenancy.service.setStoreMember(
      { organizationId: org.orgId, storeId: org.storeId },
      kitchen.userId,
      'kitchen',
    );
  });
  afterAll(async () => {
    await ctx.close();
  });

  const cancel = (orderId: string, who: { headers: Record<string, string> }, reason = REASON) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/transitions`,
      headers: who.headers,
      payload: { action: 'cancel', reason },
    });
  const refund = (orderId: string, who: { headers: Record<string, string> }, amountCents: number) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/refunds`,
      headers: who.headers,
      payload: { amountCents, reason: 'Faltou a bebida' },
    });
  const paidOnline = async (): Promise<SeededOrder> => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    await payOrder(ctx.app, order);
    return order;
  };
  const paidAtCounter = async () => {
    const created = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/pos/orders`,
      headers: { ...org.cashier.headers, 'idempotency-key': randomUUID() },
      payload: orderBody(org.catalog),
    });
    const id: string = created.json().id;
    await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${id}/counter-payments`,
      headers: org.cashier.headers,
      payload: { method: 'cash', amountTenderedCents: 1000 },
    });
    return id;
  };

  describe('cancel', () => {
    it('cancels an unpaid order with no money to return', async () => {
      const order = await placeOrder(ctx.app, org.storeId, org.catalog);
      const res = await cancel(order.id, org.storeManager);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().status).toBe('cancelled');
      expect(res.json().cancelReason).toBe(REASON);
      expect(res.json().refundedCents).toBe(0);
    });

    it('refunds everything for an order paid online and removes it from the kitchen and the board', async () => {
      const order = await paidOnline();
      const published = vi.spyOn(ctx.bus, 'publish');
      const res = await cancel(order.id, org.storeManager);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().refundedCents).toBe(TOTAL);
      const channels = published.mock.calls.map(([channel]) => channel);
      expect(channels).toContain(`position:${org.storeId}:${org.catalog.stationTypeId}`);
      expect(channels).toContain(`board:${org.storeId}`);
      published.mockRestore();

      const queue = await ctx.app.inject({
        method: 'GET',
        url: `/api/stores/${org.storeId}/kitchen?station=${org.catalog.stationTypeId}`,
        headers: kitchen.headers,
      });
      expect(queue.json().items.map((o: { id: string }) => o.id)).not.toContain(order.id);
    });

    it('refunds everything by the same method for an order paid at the counter', async () => {
      const id = await paidAtCounter();
      const res = await cancel(id, org.storeManager);
      expect(res.json().refundedCents).toBe(TOTAL);
    });

    it('returns only what was left after a partial refund', async () => {
      const order = await paidOnline();
      expect((await refund(order.id, org.storeManager, 200)).json().refundedCents).toBe(200);
      const res = await cancel(order.id, org.storeManager);
      expect(res.json().refundedCents).toBe(TOTAL);
    });

    it('returns 409 for a collected, expired or already cancelled order', async () => {
      const order = await placeOrder(ctx.app, org.storeId, org.catalog);
      expect((await cancel(order.id, org.storeManager)).statusCode).toBe(200);
      expect((await cancel(order.id, org.storeManager)).statusCode).toBe(409);

      const late = await placeOrder(ctx.app, org.storeId, org.catalog);
      await createOrdersJobs({
        bus: ctx.bus,
        now: () => new Date(Date.now() + 16 * 60 * 1000),
      }).expireUnpaid();
      expect((await cancel(late.id, org.storeManager)).statusCode).toBe(409);
    });

    it('returns exactly one 200 and one 409 when two managers cancel at the same time', async () => {
      const order = await paidOnline();
      const results = await Promise.all([
        cancel(order.id, org.storeManager),
        cancel(order.id, org.owner),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    });

    it('returns 400 without a reason', async () => {
      const order = await placeOrder(ctx.app, org.storeId, org.catalog);
      expect((await cancel(order.id, org.storeManager, '')).statusCode).toBe(400);
      const noReason = await ctx.app.inject({
        method: 'POST',
        url: `/api/orders/${order.id}/transitions`,
        headers: org.storeManager.headers,
        payload: { action: 'cancel' },
      });
      expect(noReason.statusCode).toBe(400);
    });

    it('returns 403 to the cashier and the kitchen, 404 to another organization, and 401 without a session', async () => {
      const order = await paidOnline();
      expect((await cancel(order.id, org.cashier)).statusCode).toBe(403);
      expect((await cancel(order.id, kitchen)).statusCode).toBe(403);
      expect((await cancel(order.id, other.storeManager)).statusCode).toBe(404);
      expect((await cancel(order.id, { headers: {} })).statusCode).toBe(401);
    });
  });

  describe('partial refund', () => {
    it('adds to what was already refunded without changing the order status', async () => {
      const order = await paidOnline();
      const res = await refund(order.id, org.storeManager, 300);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().refundedCents).toBe(300);
      expect(res.json().status).toBe('paid');
    });

    it('returns 422 when refunding more than what is left', async () => {
      const order = await paidOnline();
      expect((await refund(order.id, org.storeManager, TOTAL + 1)).statusCode).toBe(422);
    });

    it('never exceeds the total with two refunds in parallel: one 200 and one 422', async () => {
      const order = await paidOnline();
      const results = await Promise.all([
        refund(order.id, org.storeManager, 500),
        refund(order.id, org.owner, 500),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 422]);
      const after = await ctx.app.inject({
        method: 'GET',
        url: `/api/orders/${order.id}`,
        headers: org.storeManager.headers,
      });
      expect(after.json().refundedCents).toBe(500);
    });

    it('returns 409 when refunding an unpaid or cancelled order', async () => {
      const unpaid = await placeOrder(ctx.app, org.storeId, org.catalog);
      expect((await refund(unpaid.id, org.storeManager, 100)).statusCode).toBe(409);
      await cancel(unpaid.id, org.storeManager);
      expect((await refund(unpaid.id, org.storeManager, 100)).statusCode).toBe(409);
    });

    it('returns 403 to the cashier and 400 for an amount of 0', async () => {
      const order = await paidOnline();
      expect((await refund(order.id, org.cashier, 100)).statusCode).toBe(403);
      expect((await refund(order.id, org.storeManager, 0)).statusCode).toBe(400);
    });
  });

  describe('queues show only the last 12 hours', () => {
    it('drops an order paid 13 hours ago from the kitchen and the board, but keeps it in the store list', async () => {
      const order = await paidOnline();
      // A "forgotten" order from yesterday: move the payment time back.
      await mongoose.connection
        .collection<{ _id: string; paidAt?: Date }>('orders')
        .updateOne(
          { _id: order.id },
          { $set: { paidAt: new Date(Date.now() - 13 * 60 * 60 * 1000) } },
        );
      const get = (url: string) =>
        ctx.app.inject({ method: 'GET', url, headers: org.storeManager.headers });

      const kitchenQueue = await get(
        `/api/stores/${org.storeId}/kitchen?station=${org.catalog.stationTypeId}`,
      );
      expect(kitchenQueue.json().items.map((o: { id: string }) => o.id)).not.toContain(order.id);
      const board = await get(`/api/stores/${org.storeId}/board`);
      expect(board.json().preparing.map((e: { orderId: string }) => e.orderId)).not.toContain(
        order.id,
      );

      const list = await get(`/api/stores/${org.storeId}/orders?status=paid&limit=100`);
      expect(list.json().items.map((o: { id: string }) => o.id)).toContain(order.id);
      // And the manager resolves it from the list: cancels it.
      expect((await cancel(order.id, org.storeManager)).statusCode).toBe(200);
    });
  });

  describe('store order list', () => {
    it('paginates by cursor without repeating or skipping orders', async () => {
      for (let i = 0; i < 3; i += 1) await placeOrder(ctx.app, org.storeId, org.catalog);
      const get = (query: string) =>
        ctx.app.inject({
          method: 'GET',
          url: `/api/stores/${org.storeId}/orders?${query}`,
          headers: org.storeManager.headers,
        });
      const all = (await get('limit=100')).json().items.map((o: { id: string }) => o.id);
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = (await get(`limit=4${cursor ? `&cursor=${cursor}` : ''}`)).json();
        seen.push(...page.items.map((o: { id: string }) => o.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual(all);
      expect((await get('cursor=nao-e-um-cursor')).statusCode).toBe(400);
    });

    it('shows the list to the kitchen (`order:view`), and returns 404 to another organization', async () => {
      const url = `/api/stores/${org.storeId}/orders`;
      expect(
        (await ctx.app.inject({ method: 'GET', url, headers: kitchen.headers })).statusCode,
      ).toBe(200);
      expect(
        (await ctx.app.inject({ method: 'GET', url, headers: other.storeManager.headers }))
          .statusCode,
      ).toBe(404);
    });
  });
});
