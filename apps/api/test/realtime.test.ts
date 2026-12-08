import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerUser, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { payOrder, placeOrder, seedOrg, type SeededOrg } from './helpers/seed.ts';
import { openStream, type TestStream } from './helpers/sse.ts';
import { pairDevice, startPairing } from './helpers/devices.ts';

/** SSE needs a server listening on a port: `inject` does not read never-ending responses. */
describe('real time (SSE)', () => {
  let ctx: TestContext;
  let base: string;
  let a: SeededOrg;
  let b: SeededOrg;
  let kitchen: LoggedIn;
  const open: TestStream[] = [];

  beforeAll(async () => {
    ctx = await buildTestApp();
    a = await seedOrg(ctx.app, ctx.modules, 'RtA');
    b = await seedOrg(ctx.app, ctx.modules, 'RtB');
    kitchen = await registerUser(ctx.app, 'Cozinha RT');
    await ctx.modules.tenancy.service.setStoreMember(
      { organizationId: a.orgId, storeId: a.storeId },
      kitchen.userId,
      'kitchen',
    );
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
  const storeStream = (storeId: string, channels: string, who?: LoggedIn) =>
    stream(`/api/stores/${storeId}/stream?channels=${channels}`, who ? who.headers : {});

  describe('authorization on open', () => {
    it('returns 400 for an unknown channel and 404 for an unknown store (public channel)', async () => {
      expect((await storeStream(a.storeId, 'cozinha')).status).toBe(400);
      expect((await storeStream('00000000-0000-4000-8000-000000000000', 'menu')).status).toBe(404);
    });

    it('keeps the menu public and requires a store role for the status board (401 without a session)', async () => {
      expect((await storeStream(a.storeId, 'menu')).status).toBe(200);
      expect((await storeStream(a.storeId, 'board')).status).toBe(401);
      expect((await storeStream(a.storeId, 'board', a.cashier)).status).toBe(200);
    });

    it('returns 404 for a store of another organization and 403 for a role without the channel permission', async () => {
      expect((await storeStream(a.storeId, 'board', b.owner)).status).toBe(404);
      expect(
        (await storeStream(a.storeId, `position:${a.catalog.stationTypeId}`, a.cashier)).status,
      ).toBe(403);
      expect((await storeStream(a.storeId, 'board,assembly', a.cashier)).status).toBe(403);
    });

    it('opens the order channel only with that order cookie', async () => {
      const order = await placeOrder(ctx.app, a.storeId, a.catalog);
      expect((await stream(`/api/orders/${order.id}/stream`)).status).toBe(404);
      expect((await stream(`/api/orders/${order.id}/stream`, b.order.guestHeaders)).status).toBe(
        404,
      );
      expect((await stream(`/api/orders/${order.id}/stream`, order.guestHeaders)).status).toBe(200);
    });
  });

  describe('event delivery', () => {
    it('notifies the station, assembly, board and customer on payment, with no names on the board', async () => {
      const order = await placeOrder(ctx.app, a.storeId, a.catalog);
      const position = await storeStream(a.storeId, `position:${a.catalog.stationTypeId}`, kitchen);
      const screens = await storeStream(a.storeId, 'board,assembly', kitchen);
      const customer = await stream(`/api/orders/${order.id}/stream`, order.guestHeaders);
      const otherStore = await storeStream(b.storeId, 'board', b.owner);

      await payOrder(ctx.app, order);

      await position.waitFor((e) => e.type === 'ticket.changed' && e.payload.orderId === order.id);
      await screens.waitFor((e) => e.type === 'order.changed' && e.payload.orderId === order.id);
      await screens.waitFor(
        (e) =>
          e.type === 'board.update' &&
          e.payload.number === order.number &&
          e.payload.status === 'preparing',
      );
      await customer.waitFor((e) => e.type === 'order.status' && e.payload.status === 'paid');

      expect(screens.raw()).not.toContain('Cliente'); // the customer name never goes on the board channel
      expect(otherStore.events.some((e) => e.payload.orderId === order.id)).toBe(false);
    });

    it('delivers "ready" to the status board and the customer', async () => {
      const order = await placeOrder(ctx.app, a.storeId, a.catalog);
      await payOrder(ctx.app, order);
      const board = await storeStream(a.storeId, 'board', kitchen);
      const customer = await stream(`/api/orders/${order.id}/stream`, order.guestHeaders);
      const url = `/api/orders/${order.id}/tickets/${a.catalog.stationTypeId}/transitions`;
      for (const action of ['start', 'done']) {
        await ctx.app.inject({
          method: 'POST',
          url,
          headers: kitchen.headers,
          payload: { action },
        });
      }
      await ctx.app.inject({
        method: 'POST',
        url: `/api/orders/${order.id}/transitions`,
        headers: kitchen.headers,
        payload: { action: 'ready' },
      });
      await board.waitFor(
        (e) =>
          e.type === 'board.update' &&
          e.payload.orderId === order.id &&
          e.payload.status === 'ready',
      );
      await customer.waitFor((e) => e.type === 'order.status' && e.payload.status === 'ready');
    });

    it('delivers the approval to the unpaired screen through its channel', async () => {
      const screen = await startPairing(ctx.app);
      expect((await stream('/api/devices/pairings/stream')).status).toBe(404); // without the secret
      const waiting = await stream('/api/devices/pairings/stream', screen.pairingHeaders);
      expect(waiting.status).toBe(200);
      await ctx.app.inject({
        method: 'POST',
        url: `/api/stores/${a.storeId}/devices`,
        headers: a.owner.headers,
        payload: { userCode: screen.userCode, kind: 'board', name: 'TV' },
      });
      await waiting.waitFor((e) => e.type === 'pairing.approved');
    });

    it('closes the open connection of a screen as soon as it is revoked', async () => {
      const device = await pairDevice(ctx.app, a.owner, a.storeId, 'board');
      const before = ctx.modules.realtime.hub.size;
      const screen = await storeStream(a.storeId, 'board', {
        userId: '',
        email: '',
        headers: device.headers,
      });
      expect(screen.status).toBe(200);
      await expect.poll(() => ctx.modules.realtime.hub.size).toBe(before + 1);
      await ctx.app.inject({
        method: 'DELETE',
        url: `/api/stores/${a.storeId}/devices/${device.deviceId}`,
        headers: a.owner.headers,
      });
      await expect.poll(() => ctx.modules.realtime.hub.size).toBe(before);
    });

    it('returns 403 when a station KDS opens another station channel', async () => {
      const kds = await pairDevice(ctx.app, a.owner, a.storeId, 'kds_station', [
        a.catalog.stationTypeId,
      ]);
      const as = { userId: '', email: '', headers: kds.headers };
      expect((await storeStream(a.storeId, `position:${a.catalog.stationTypeId}`, as)).status).toBe(
        200,
      );
      const otherStation = '00000000-0000-4000-8000-000000000001';
      expect((await storeStream(a.storeId, `position:${otherStation}`, as)).status).toBe(403);
    });

    it('frees the server connection when the client closes', async () => {
      const before = ctx.modules.realtime.hub.size;
      const s = await storeStream(a.storeId, 'menu');
      await expect.poll(() => ctx.modules.realtime.hub.size).toBe(before + 1);
      s.close();
      await expect.poll(() => ctx.modules.realtime.hub.size).toBe(before);
    });
  });
});
