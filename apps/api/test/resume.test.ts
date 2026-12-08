import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrdersJobs } from '../src/modules/orders/index.ts';
import { createRecordingBus } from '../src/modules/realtime/index.ts';
import { MemoryEventBus } from '../src/platform/eventbus/index.ts';
import type { LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { orderBody, payOrder, placeOrder, seedOrg, type SeededOrg } from './helpers/seed.ts';
import { openStream, type TestStream } from './helpers/sse.ts';

/**
 * Resuming SSE with `Last-Event-ID` (plan, §8): each store event has a number, is kept
 * for 24 h, and a reconnecting client receives what it missed, or `resync`.
 */
describe('real time: resuming with Last-Event-ID', () => {
  let ctx: TestContext;
  let base: string;
  let a: SeededOrg;
  let b: SeededOrg;
  const open: TestStream[] = [];

  beforeAll(async () => {
    ctx = await buildTestApp();
    a = await seedOrg(ctx.app, ctx.modules, 'ResA');
    b = await seedOrg(ctx.app, ctx.modules, 'ResB');
    base = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  });
  afterAll(async () => {
    for (const s of open) s.close();
    await ctx.close();
  });

  const stream = async (path: string, headers: Record<string, string> = {}) => {
    const s = await openStream(`${base}${path}`, headers);
    open.push(s);
    return s;
  };
  const board = (who: LoggedIn, lastEventId?: string, storeId = a.storeId) =>
    stream(`/api/stores/${storeId}/stream?channels=board`, {
      ...who.headers,
      ...(lastEventId === undefined ? {} : { 'last-event-id': lastEventId }),
    });
  /** Publishes the way modules publish: through the recording bus. */
  const notice = (n: number, storeId = a.storeId, channel = 'board') =>
    ctx.modules.bus.publish(`${channel}:${storeId}`, {
      type: 'board.update',
      payload: { orderId: randomUUID(), number: `T-${n}`, status: 'preparing' },
    });
  const numbers = (s: TestStream) =>
    s.events.filter((e) => e.type === 'board.update').map((e) => e.payload.number);

  it('gives every event an id (the store seq), always increasing', async () => {
    const s = await board(a.cashier);
    await notice(1);
    await notice(2);
    await s.waitFor((e) => e.payload.number === 'T-2');
    const ids = s.ids.map(Number);
    expect(ids.every((id) => Number.isInteger(id) && id > 0)).toBe(true);
    expect(ids[1]).toBeGreaterThan(ids[0] ?? Infinity);
    // The seq is not in `data:`: the event is still the contract one.
    expect(s.raw()).not.toContain('"seq"');
    s.close();
  });

  it('delivers only what was missed, in order, on reconnect: no other channels or stores', async () => {
    const first = await board(a.cashier);
    await notice(10);
    await first.waitFor((e) => e.payload.number === 'T-10');
    const lastId = first.ids.at(-1) ?? '';
    first.close();

    // While the screen is disconnected:
    await notice(11);
    await notice(12, a.storeId, 'pos'); // another channel, which this connection did not open
    await notice(13, b.storeId); // another store
    await notice(14);

    const again = await board(a.cashier, lastId);
    await again.waitFor((e) => e.payload.number === 'T-14');
    expect(numbers(again)).toEqual(['T-11', 'T-14']);
    expect(again.ids.map(Number)).toEqual([...again.ids.map(Number)].sort((x, y) => x - y));
  });

  it('delivers an event published during the resume exactly once: neither lost nor repeated', async () => {
    const first = await board(a.cashier);
    await notice(20);
    await first.waitFor((e) => e.payload.number === 'T-20');
    const lastId = first.ids.at(-1) ?? '';
    first.close();
    for (let i = 21; i <= 60; i += 1) await notice(i); // 40 a reenviar

    // Reconnect and publish right away, without waiting: live notices cross the read.
    const reconnecting = board(a.cashier, lastId);
    const live = Promise.all([61, 62, 63].map((n) => notice(n)));
    const again = await reconnecting;
    await live;
    await again.waitFor((e) => e.payload.number === 'T-63');
    await new Promise((r) => setTimeout(r, 100));

    const got = numbers(again);
    expect(new Set(got).size).toBe(got.length); // nenhum repetido
    for (let i = 21; i <= 63; i += 1) expect(got).toContain(`T-${i}`); // nenhum perdido
  });

  it('sends resync when the range is no longer stored (TTL)', async () => {
    const first = await board(a.cashier);
    await notice(70);
    await first.waitFor((e) => e.payload.number === 'T-70');
    const lastId = first.ids.at(-1) ?? '';
    first.close();
    await notice(71);
    // The TTL deleted this store's events (here, by hand).
    await mongoose.connection.collection('events').deleteMany({ storeId: a.storeId });
    await notice(72);

    const again = await board(a.cashier, lastId);
    await again.waitFor((e) => e.type === 'resync');
    expect(again.events[0]?.type).toBe('resync');
    // After the resync, live notices keep arriving.
    await notice(73);
    await again.waitFor((e) => e.payload.number === 'T-73');
  });

  it('sends resync for an id "from the future" (another database), and later notices arrive', async () => {
    const again = await board(a.cashier, '999999999');
    await again.waitFor((e) => e.type === 'resync');
    await notice(80);
    await again.waitFor((e) => e.payload.number === 'T-80');
  });

  it('ignores a Last-Event-ID that is not a number: a new connection, without resuming', async () => {
    const s = await board(a.cashier, 'abc');
    expect(s.status).toBe(200);
    await notice(90);
    await s.waitFor((e) => e.payload.number === 'T-90');
    expect(s.events.some((e) => e.type === 'resync')).toBe(false);
  });

  it('resumes a notice from another process (the worker), even when it never arrives live', async () => {
    const pos = await stream(`/api/stores/${a.storeId}/stream?channels=pos`, a.cashier.headers);
    await notice(100, a.storeId, 'pos');
    await pos.waitFor((e) => e.payload.number === 'T-100');
    const lastId = pos.ids.at(-1) ?? '';
    pos.close();

    const created = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${a.storeId}/pos/orders`,
      headers: { ...a.cashier.headers, 'idempotency-key': randomUUID() },
      payload: orderBody(a.catalog),
    });
    const orderId: string = created.json().id;
    // The worker is another process: another bus (here without Redis, so the notice does NOT
    // reach this API's connections), but the same record in the database.
    const worker = createOrdersJobs({
      bus: createRecordingBus(new MemoryEventBus(), () => {}),
      now: () => new Date(Date.now() + 11 * 60 * 1000),
    });
    await worker.expireUnpaid();

    const again = await stream(`/api/stores/${a.storeId}/stream?channels=pos`, {
      ...a.cashier.headers,
      'last-event-id': lastId,
    });
    await again.waitFor(
      (e) =>
        e.type === 'order.changed' &&
        e.payload.orderId === orderId &&
        e.payload.status === 'expired',
    );
  });

  it('also resumes the tracking of an order (guest cookie)', async () => {
    const order = await placeOrder(ctx.app, a.storeId, a.catalog);
    // The last id the phone saw (the seq belongs to the store: it works for any of its channels).
    const probe = await board(a.cashier);
    await notice(110);
    await probe.waitFor((e) => e.payload.number === 'T-110');
    const lastId = probe.ids.at(-1) ?? '';
    probe.close();
    // Paid while the phone was offline.
    await payOrder(ctx.app, order);
    const again = await stream(`/api/orders/${order.id}/stream`, {
      ...order.guestHeaders,
      'last-event-id': lastId,
    });
    await again.waitFor((e) => e.type === 'order.status' && e.payload.status === 'paid');
    // And it never receives events of other orders in the same store.
    expect(again.events.every((e) => e.payload.orderId === order.id)).toBe(true);
  });
});
