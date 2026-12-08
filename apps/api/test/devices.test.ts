import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { pairDevice, startPairing } from './helpers/devices.ts';
import { seedOrg, type SeededOrg } from './helpers/seed.ts';

describe('paired devices', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Dev');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const approve = (payload: object, headers = org.owner.headers) =>
    ctx.app.inject({ method: 'POST', url: `/api/stores/${org.storeId}/devices`, headers, payload });
  const claim = (headers?: { cookie: string }) =>
    ctx.app.inject({
      method: 'POST',
      url: '/api/devices/pairings/claim',
      ...(headers ? { headers } : {}),
    });

  describe('pairing', () => {
    it('gives the screen a 6-digit code and a cookie bound to the pairing', async () => {
      const res = await ctx.app.inject({ method: 'POST', url: '/api/devices/pairings' });
      expect(res.statusCode).toBe(201);
      expect(res.json().userCode).toMatch(/^\d{6}$/);
      expect(res.cookies.find((c) => c.name === 'comanda_pairing')).toMatchObject({
        httpOnly: true,
        path: '/api/devices/pairings',
      });
    });

    it('gives the credential to the SAME screen, once, after approve → claim', async () => {
      const screen = await startPairing(ctx.app);
      expect((await claim(screen.pairingHeaders)).statusCode).toBe(409); // not approved yet
      const approved = await approve({
        userCode: screen.userCode,
        kind: 'board',
        name: 'TV da sala',
      });
      expect(approved.statusCode).toBe(201);
      expect(approved.json()).toMatchObject({ kind: 'board', name: 'TV da sala', claimed: false });
      // The response to the manager carries no credential.
      expect(approved.cookies.find((c) => c.name === 'comanda_device')).toBeUndefined();

      const claimed = await claim(screen.pairingHeaders);
      expect(claimed.statusCode).toBe(200);
      expect(claimed.cookies.find((c) => c.name === 'comanda_device')).toMatchObject({
        httpOnly: true,
        path: '/',
      });
      expect((await claim(screen.pairingHeaders)).statusCode).toBe(410); // single use
      expect((await claim()).statusCode).toBe(404); // without the screen secret
    });

    it('stores only hashes of the code, the secret and the credential in the database', async () => {
      const screen = await startPairing(ctx.app);
      const db = mongoose.connection.db;
      const raw = JSON.stringify(await db?.collection('pairings').find().toArray());
      expect(raw).not.toContain(screen.userCode);
      expect(raw).not.toContain(screen.pairingHeaders.cookie.split('=')[1]);
      const device = await pairDevice(ctx.app, org.owner, org.storeId, 'board');
      expect(JSON.stringify(await db?.collection('devices').find().toArray())).not.toContain(
        device.headers.cookie.split('=')[1],
      );
    });

    it('returns 404 for an invalid code and 410 for an expired one', async () => {
      expect((await approve({ userCode: '000000', kind: 'board', name: 'X' })).statusCode).toBe(
        404,
      );
      const screen = await startPairing(ctx.app);
      await mongoose.connection.db
        ?.collection('pairings')
        .updateMany(
          { status: 'pending' },
          { $set: { expiresAt: new Date(Date.now() - 1000 * 60 * 60 * 24) } },
        );
      expect(
        (await approve({ userCode: screen.userCode, kind: 'board', name: 'X' })).statusCode,
      ).toBe(410);
    });

    it('returns 422 for a station KDS with no stations or another organization’s, and for stations on a status board', async () => {
      const other = await seedOrg(ctx.app, ctx.modules, 'DevOut');
      const s1 = await startPairing(ctx.app);
      expect(
        (await approve({ userCode: s1.userCode, kind: 'kds_station', name: 'X' })).statusCode,
      ).toBe(422);
      expect(
        (
          await approve({
            userCode: s1.userCode,
            kind: 'kds_station',
            name: 'X',
            stationTypeIds: [other.catalog.stationTypeId],
          })
        ).statusCode,
      ).toBe(422);
      expect(
        (
          await approve({
            userCode: s1.userCode,
            kind: 'board',
            name: 'X',
            stationTypeIds: [org.catalog.stationTypeId],
          })
        ).statusCode,
      ).toBe(422);
    });

    it('returns 403 when the cashier pairs screens', async () => {
      const screen = await startPairing(ctx.app);
      expect(
        (
          await approve(
            { userCode: screen.userCode, kind: 'board', name: 'X' },
            org.cashier.headers,
          )
        ).statusCode,
      ).toBe(403);
    });
  });

  describe('the device port', () => {
    it('tells the screen what it is, and returns 404 to a person on /devices/me', async () => {
      const device = await pairDevice(ctx.app, org.owner, org.storeId, 'kds_station', [
        org.catalog.stationTypeId,
      ]);
      const me = await ctx.app.inject({
        method: 'GET',
        url: '/api/devices/me',
        headers: device.headers,
      });
      expect(me.json()).toMatchObject({
        kind: 'kds_station',
        storeId: org.storeId,
        stationTypeIds: [org.catalog.stationTypeId],
      });
      expect(
        (
          await ctx.app.inject({
            method: 'GET',
            url: '/api/devices/me',
            headers: org.owner.headers,
          })
        ).statusCode,
      ).toBe(404);
    });

    it('lets a status board see its store board and nothing else', async () => {
      const get = (url: string) =>
        ctx.app.inject({ method: 'GET', url, headers: org.device.headers });
      expect((await get(`/api/stores/${org.storeId}/board`)).statusCode).toBe(200);
      expect((await get(`/api/stores/${org.storeId}/assembly`)).statusCode).toBe(403);
      expect((await get(`/api/orgs/${org.orgId}`)).statusCode).toBe(404);
      expect((await get('/api/auth/me')).statusCode).toBe(403);
      const createOrg = await ctx.app.inject({
        method: 'POST',
        url: '/api/orgs',
        headers: org.device.headers,
        payload: { name: 'X', slug: 'de-um-ecra' },
      });
      expect(createOrg.statusCode).toBe(403);
    });

    it('lets a station KDS see and advance only ITS stations', async () => {
      const other = await ctx.app.inject({
        method: 'POST',
        url: `/api/orgs/${org.orgId}/station-types`,
        headers: org.owner.headers,
        payload: { name: 'Fritadeira' },
      });
      const kds = await pairDevice(ctx.app, org.owner, org.storeId, 'kds_station', [
        org.catalog.stationTypeId,
      ]);
      const queue = (station: string) =>
        ctx.app.inject({
          method: 'GET',
          url: `/api/stores/${org.storeId}/kitchen?station=${station}`,
          headers: kds.headers,
        });
      expect((await queue(org.catalog.stationTypeId)).statusCode).toBe(200);
      expect((await queue(other.json().id)).statusCode).toBe(403);

      const start = await ctx.app.inject({
        method: 'POST',
        url: `/api/orders/${org.order.id}/tickets/${org.catalog.stationTypeId}/transitions`,
        headers: kds.headers,
        payload: { action: 'start' },
      });
      expect(start.statusCode, start.body).toBe(200);
    });

    it('invalidates the credential on the next request after revoking', async () => {
      const device = await pairDevice(ctx.app, org.owner, org.storeId, 'board');
      const me = () =>
        ctx.app.inject({ method: 'GET', url: '/api/devices/me', headers: device.headers });
      expect((await me()).statusCode).toBe(200);
      const list = await ctx.app.inject({
        method: 'GET',
        url: `/api/stores/${org.storeId}/devices`,
        headers: org.owner.headers,
      });
      expect(list.json().items.find((d: { id: string }) => d.id === device.deviceId)).toMatchObject(
        { claimed: true },
      );

      const revoked = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/stores/${org.storeId}/devices/${device.deviceId}`,
        headers: org.owner.headers,
      });
      expect(revoked.statusCode).toBe(204);
      expect((await me()).statusCode).toBe(401);
    });
  });
});
