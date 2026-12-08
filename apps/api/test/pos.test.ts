import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerUser, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { pairDevice, type PairedDevice } from './helpers/devices.ts';
import { orderBody, placeOrder, seedOrg, type SeededOrg } from './helpers/seed.ts';

/** The total of the seed product, with no extras. */
const TOTAL = 750;

describe('counter and kiosk: channel, queue and payment at the counter', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  let other: SeededOrg;
  let kitchen: LoggedIn;
  let kiosk: PairedDevice;

  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Caixa');
    other = await seedOrg(ctx.app, ctx.modules, 'Outra');
    kitchen = await registerUser(ctx.app, 'Cozinha');
    await ctx.modules.tenancy.service.setStoreMember(
      { organizationId: org.orgId, storeId: org.storeId },
      kitchen.userId,
      'kitchen',
    );
    kiosk = await pairDevice(ctx.app, org.owner, org.storeId, 'kiosk');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const body = (overrides: object = {}) => orderBody(org.catalog, overrides);
  const atCounter = (headers: Record<string, string>, payload: object = body()) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/pos/orders`,
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload,
    });
  const publicOrder = (headers: Record<string, string>, payload: object) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/orders`,
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload,
    });
  const pay = (orderId: string, headers: Record<string, string>, payload: object) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/counter-payments`,
      headers,
      payload,
    });
  const queues = () =>
    ctx.app.inject({
      method: 'GET',
      url: `/api/stores/${org.storeId}/pos`,
      headers: org.cashier.headers,
    });

  describe('the channel comes from the requester, never from the body', () => {
    it('records a `pos` order at the counter, with no order cookie and 10 min to pay', async () => {
      const res = await atCounter(org.cashier.headers, body({ customer: undefined }));
      expect(res.statusCode, res.body).toBe(201);
      const order = res.json();
      expect(order.channel).toBe('pos');
      expect(order.customerName).toBe('');
      expect(res.cookies.find((c) => c.name === 'comanda_order')).toBeUndefined();
      const window = Date.parse(order.expiresAt) - Date.parse(order.createdAt);
      // `createdAt` comes from Mongoose, a few milliseconds after the service clock.
      expect(Math.abs(window - 10 * 60 * 1000)).toBeLessThan(1000);
    });

    it('creates a `kiosk` order from a paired kiosk, with no name or email', async () => {
      const res = await publicOrder(
        kiosk.headers,
        body({ customer: undefined, payAtCounter: true }),
      );
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json().channel).toBe('kiosk');
      expect(res.json().payAtCounter).toBe(true);
      // The order cookie exists (for "pay here"), but it is short-lived.
      const cookie = res.cookies.find((c) => c.name === 'comanda_order');
      expect(cookie?.maxAge).toBe(30 * 60);
    });

    it('creates an `online` order for a guest, which requires the email', async () => {
      const ok = await publicOrder({}, body());
      expect(ok.json().channel).toBe('online');
      const noEmail = await publicOrder({}, body({ customer: { name: 'Ana' } }));
      expect(noEmail.statusCode).toBe(400);
    });

    it('accepts "pay at the counter" only from the kiosk', async () => {
      expect((await publicOrder({}, body({ payAtCounter: true }))).statusCode).toBe(400);
      expect((await atCounter(org.cashier.headers, body({ payAtCounter: true }))).statusCode).toBe(
        400,
      );
    });

    it('returns 403 to a screen that is not a kiosk, and 404 to one from another store', async () => {
      const board = await publicOrder(org.device.headers, body());
      expect(board.statusCode).toBe(403);
      const foreign = await publicOrder(other.device.headers, body());
      expect(foreign.statusCode).toBe(404);
    });

    it('returns 401 without a session, 403 to the kiosk, 404 without a role and 403 to the kitchen on the counter route', async () => {
      expect((await atCounter({})).statusCode).toBe(401);
      // The kiosk has `order:create`, but the counter is for people.
      expect((await atCounter(kiosk.headers)).statusCode).toBe(403);
      const stranger = await registerUser(ctx.app, 'Cliente');
      expect((await atCounter(stranger.headers)).statusCode).toBe(404);
      expect((await atCounter(kitchen.headers)).statusCode).toBe(403);
    });
  });

  describe('counter queues', () => {
    it('lists counter orders and kiosk "pay at the counter" orders as waiting, never online ones', async () => {
      const pos = (await atCounter(org.cashier.headers)).json();
      const counterKiosk = (
        await publicOrder(kiosk.headers, body({ customer: undefined, payAtCounter: true }))
      ).json();
      const hereKiosk = (await publicOrder(kiosk.headers, body({ customer: undefined }))).json();
      const online = (await publicOrder({}, body())).json();

      const res = await queues();
      expect(res.statusCode).toBe(200);
      const ids = res.json().awaitingPayment.map((o: { id: string }) => o.id);
      expect(ids).toEqual(expect.arrayContaining([pos.id, counterKiosk.id]));
      expect(ids).not.toContain(hereKiosk.id);
      expect(ids).not.toContain(online.id);
    });

    it('returns 403 when the kitchen reads the counter queues', async () => {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/stores/${org.storeId}/pos`,
        headers: kitchen.headers,
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('receiving at the counter', () => {
    const newCounterOrder = async () => (await atCounter(org.cashier.headers)).json();

    it('computes the change for cash, marks the order paid and creates the tickets', async () => {
      const published = vi.spyOn(ctx.bus, 'publish');
      const order = await newCounterOrder();
      const res = await pay(order.id, org.cashier.headers, {
        method: 'cash',
        amountTenderedCents: 1000,
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().changeCents).toBe(1000 - TOTAL);
      expect(res.json().order.status).toBe('paid');
      expect(res.json().order.tickets).toHaveLength(1);
      // The kitchen and the counter are notified, as with an online payment.
      const channels = published.mock.calls.map(([channel]) => channel);
      expect(channels).toContain(`position:${org.storeId}:${org.catalog.stationTypeId}`);
      expect(channels).toContain(`pos:${org.storeId}`);
      published.mockRestore();

      const awaiting = (await queues()).json().awaitingPayment.map((o: { id: string }) => o.id);
      expect(awaiting).not.toContain(order.id);
    });

    it('gives no change for card and MB Way', async () => {
      for (const method of ['card', 'mbway']) {
        const order = await newCounterOrder();
        const res = await pay(order.id, org.cashier.headers, { method });
        expect(res.statusCode, res.body).toBe(200);
        expect(res.json().changeCents).toBe(0);
      }
    });

    it('receives a kiosk "pay at the counter" order the same way', async () => {
      const order = (
        await publicOrder(kiosk.headers, body({ customer: undefined, payAtCounter: true }))
      ).json();
      const res = await pay(order.id, org.cashier.headers, { method: 'card' });
      expect(res.statusCode, res.body).toBe(200);
    });

    it('returns 422 for too little tendered, and 400 for cash without an amount or an invented method', async () => {
      const order = await newCounterOrder();
      const short = await pay(order.id, org.cashier.headers, {
        method: 'cash',
        amountTenderedCents: TOTAL - 1,
      });
      expect(short.statusCode).toBe(422);
      expect((await pay(order.id, org.cashier.headers, { method: 'cash' })).statusCode).toBe(400);
      expect((await pay(order.id, org.cashier.headers, { method: 'cheque' })).statusCode).toBe(400);
      // Nada ficou pago.
      const awaiting = (await queues()).json().awaitingPayment.map((o: { id: string }) => o.id);
      expect(awaiting).toContain(order.id);
    });

    it('returns 409 for an order that is already paid', async () => {
      const order = await newCounterOrder();
      expect((await pay(order.id, org.cashier.headers, { method: 'card' })).statusCode).toBe(200);
      expect((await pay(order.id, org.cashier.headers, { method: 'card' })).statusCode).toBe(409);
    });

    it('returns exactly one 200 and one 409 when two counters receive at the same time', async () => {
      const order = await newCounterOrder();
      const results = await Promise.all([
        pay(order.id, org.cashier.headers, { method: 'card' }),
        pay(order.id, org.storeManager.headers, { method: 'mbway' }),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    });

    it('returns 401 without a session, 403 to the kiosk and the kitchen, and 404 to another organization', async () => {
      const order = await newCounterOrder();
      const card = { method: 'card' };
      expect((await pay(order.id, {}, card)).statusCode).toBe(401);
      expect((await pay(order.id, kiosk.headers, card)).statusCode).toBe(403);
      expect((await pay(order.id, kitchen.headers, card)).statusCode).toBe(403);
      expect((await pay(order.id, other.cashier.headers, card)).statusCode).toBe(404);
    });

    it('shows a ready order under "ready" and removes it once collected', async () => {
      const order = await newCounterOrder();
      await pay(order.id, org.cashier.headers, { method: 'card' });
      const kitchenDoes = (action: string) =>
        ctx.app.inject({
          method: 'POST',
          url: `/api/orders/${order.id}/tickets/${org.catalog.stationTypeId}/transitions`,
          headers: kitchen.headers,
          payload: { action },
        });
      const transition = (action: string, who: LoggedIn) =>
        ctx.app.inject({
          method: 'POST',
          url: `/api/orders/${order.id}/transitions`,
          headers: who.headers,
          payload: { action },
        });
      await kitchenDoes('start');
      await kitchenDoes('done');
      expect((await transition('ready', kitchen)).statusCode).toBe(200);

      const ready = () => queues().then((r) => r.json().ready.map((o: { id: string }) => o.id));
      expect(await ready()).toContain(order.id);
      expect((await transition('collect', org.cashier)).statusCode).toBe(200);
      expect(await ready()).not.toContain(order.id);
    });

    it('accepts counter payment for an unpaid online order too', async () => {
      const order = await placeOrder(ctx.app, org.storeId, org.catalog);
      const res = await pay(order.id, org.cashier.headers, {
        method: 'cash',
        amountTenderedCents: TOTAL,
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().changeCents).toBe(0);
    });
  });
});
