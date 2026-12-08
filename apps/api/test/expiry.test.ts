import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createOrdersJobs } from '../src/modules/orders/index.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { pairDevice, type PairedDevice } from './helpers/devices.ts';
import { orderBody, placeOrder, seedOrg, type SeededOrg } from './helpers/seed.ts';

const MINUTE = 60 * 1000;

/**
 * The worker with a simulated clock: instead of waiting 15 minutes, the job gets a
 * `now()` in the future. The database is the same as in the API tests.
 */
describe('worker: expiring unpaid orders', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  let kiosk: PairedDevice;

  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Exp');
    kiosk = await pairDevice(ctx.app, org.owner, org.storeId, 'kiosk');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const jobsAt = (at: Date) => createOrdersJobs({ bus: ctx.bus, now: () => at });
  const statusOf = async (orderId: string) => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/orders/${orderId}`,
      headers: org.cashier.headers,
    });
    return res.json().status;
  };
  const kioskOrder = async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/orders`,
      headers: { ...kiosk.headers, 'idempotency-key': randomUUID() },
      payload: orderBody(org.catalog, { customer: undefined, payAtCounter: true }),
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json().id as string;
  };

  it('expires an online order at 15 minutes, and not before', async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    const now = Date.now();
    await jobsAt(new Date(now + 14 * MINUTE)).expireUnpaid();
    expect(await statusOf(order.id)).toBe('awaiting_payment');
    await jobsAt(new Date(now + 16 * MINUTE)).expireUnpaid();
    expect(await statusOf(order.id)).toBe('expired');
  });

  it('expires a kiosk order at 10 minutes and removes it from the counter queue with a notice', async () => {
    const orderId = await kioskOrder();
    const published = vi.spyOn(ctx.bus, 'publish');
    await jobsAt(new Date(Date.now() + 11 * MINUTE)).expireUnpaid();
    expect(await statusOf(orderId)).toBe('expired');
    expect(published).toHaveBeenCalledWith(`pos:${org.storeId}`, {
      type: 'order.changed',
      payload: { orderId, status: 'expired' },
    });
    expect(published).toHaveBeenCalledWith(`order:${org.storeId}:${orderId}`, {
      type: 'order.status',
      payload: { orderId, status: 'expired' },
    });
    published.mockRestore();
    const queue = await ctx.app.inject({
      method: 'GET',
      url: `/api/stores/${org.storeId}/pos`,
      headers: org.cashier.headers,
    });
    expect(queue.json().awaitingPayment.map((o: { id: string }) => o.id)).not.toContain(orderId);
  });

  it('never expires a paid order', async () => {
    // The seed order is already paid.
    await jobsAt(new Date(Date.now() + 60 * MINUTE)).expireUnpaid();
    expect(await statusOf(org.order.id)).not.toBe('expired');
  });

  it('expires each order ONCE when two worker copies run at the same time, without a lock', async () => {
    const ids = await Promise.all([1, 2, 3, 4, 5].map(() => kioskOrder()));
    const at = new Date(Date.now() + 11 * MINUTE);
    const published = vi.spyOn(ctx.bus, 'publish');
    const [first, second] = await Promise.all([
      jobsAt(at).expireUnpaid(),
      jobsAt(at).expireUnpaid(),
    ]);
    // Between the two, the 5 (and only those, since the earlier ones already expired).
    expect(first + second).toBe(5);
    // A single notice per order: only whoever won the findOneAndUpdate publishes.
    for (const orderId of ids) {
      const notices = published.mock.calls.filter(
        ([channel]) => channel === `order:${org.storeId}:${orderId}`,
      );
      expect(notices).toHaveLength(1);
      const order = await ctx.app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}`,
        headers: org.cashier.headers,
      });
      const expired = order
        .json()
        .timeline.filter((t: { status: string }) => t.status === 'expired');
      expect(expired).toHaveLength(1);
    }
    published.mockRestore();
  });

  it('refunds a payment that arrives after expiry, and the order stays expired', async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    const started = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/payments`,
      headers: order.guestHeaders,
    });
    expect(started.statusCode).toBe(200);
    await jobsAt(new Date(Date.now() + 16 * MINUTE)).expireUnpaid();

    // The customer took too long: only now do they approve at the provider.
    const decided = await ctx.app.inject({
      method: 'POST',
      url: `/api/fake-provider/intents/${started.json().intentId}/decision`,
      payload: { outcome: 'approve' },
    });
    expect(decided.json().status).toBe('refunded');
    expect(await statusOf(order.id)).toBe('expired');
  });

  it('returns 409 when the counter charges an expired order', async () => {
    const orderId = await kioskOrder();
    await jobsAt(new Date(Date.now() + 11 * MINUTE)).expireUnpaid();
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/counter-payments`,
      headers: org.cashier.headers,
      payload: { method: 'card' },
    });
    expect(res.statusCode).toBe(409);
  });
});
