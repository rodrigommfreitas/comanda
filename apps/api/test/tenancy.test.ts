import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerUser } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedOrg, type SeededOrg } from './helpers/seed.ts';

describe('organizations and stores', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'T');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const call = (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    who?: { headers: { cookie: string } },
    payload?: object,
  ) =>
    ctx.app.inject({
      method,
      url,
      ...(who ? { headers: who.headers } : {}),
      ...(payload ? { payload } : {}),
    });

  describe('POST /api/orgs', () => {
    it('returns 401 without a session', async () => {
      expect(
        (await call('POST', '/api/orgs', undefined, { name: 'X', slug: 'xx' })).statusCode,
      ).toBe(401);
    });

    it('creates the organization and makes the creator its owner (visible in me)', async () => {
      const user = await registerUser(ctx.app);
      const res = await call('POST', '/api/orgs', user, {
        name: 'Burgers & Co',
        slug: 'burgers-co',
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        name: 'Burgers & Co',
        slug: 'burgers-co',
        currency: 'EUR',
      });
      const me = await call('GET', '/api/auth/me', user);
      expect(me.json().organizations).toEqual([
        { id: res.json().id, name: 'Burgers & Co', slug: 'burgers-co', role: 'org_owner' },
      ]);
    });

    it('returns 409 for a repeated slug and 400 for an invalid one', async () => {
      const user = await registerUser(ctx.app);
      expect(
        (await call('POST', '/api/orgs', user, { name: 'Y', slug: org.orgSlug })).statusCode,
      ).toBe(409);
      expect(
        (await call('POST', '/api/orgs', user, { name: 'Y', slug: 'Com Espaços' })).statusCode,
      ).toBe(400);
    });
  });

  describe('stores', () => {
    it('lets the owner create a store with the default values', async () => {
      const res = await call('POST', `/api/orgs/${org.orgId}/stores`, org.owner, {
        name: 'Loja Norte',
        slug: 'norte',
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        organizationId: org.orgId,
        timezone: 'Europe/Lisbon',
        orderPrefix: 'A',
      });
    });

    it('returns 422 for an unknown time zone and 409 for a slug repeated in the organization', async () => {
      const badTz = await call('POST', `/api/orgs/${org.orgId}/stores`, org.owner, {
        name: 'X',
        slug: 'x-tz',
        timezone: 'Europe/Atlantida',
      });
      expect(badTz.statusCode).toBe(422);
      const dup = await call('POST', `/api/orgs/${org.orgId}/stores`, org.owner, {
        name: 'Outra',
        slug: 'centro',
      });
      expect(dup.statusCode).toBe(409);
    });

    it('returns 400 for organizationId in the body (the tenant comes from the identity)', async () => {
      const res = await call('POST', `/api/orgs/${org.orgId}/stores`, org.owner, {
        name: 'X',
        slug: 'x-mass',
        organizationId: randomUUID(),
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 403 when a store manager creates a store', async () => {
      const res = await call('POST', `/api/orgs/${org.orgId}/stores`, org.storeManager, {
        name: 'X',
        slug: 'x-gerente',
      });
      expect(res.statusCode).toBe(403);
    });

    it('lets the manager update their store, and returns 403 to the cashier', async () => {
      const ok = await call('PATCH', `/api/stores/${org.storeId}`, org.storeManager, {
        orderPrefix: 'B',
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().orderPrefix).toBe('B');
      const denied = await call('PATCH', `/api/stores/${org.storeId}`, org.cashier, { name: 'X' });
      expect(denied.statusCode).toBe(403);
    });

    it('returns 400 when changing the slug or sending an empty PATCH', async () => {
      expect(
        (await call('PATCH', `/api/stores/${org.storeId}`, org.owner, { slug: 'novo' })).statusCode,
      ).toBe(400);
      expect((await call('PATCH', `/api/stores/${org.storeId}`, org.owner, {})).statusCode).toBe(
        400,
      );
    });

    it('shows the cashier only their store, and the owner all of them', async () => {
      const cashierView = await call('GET', `/api/orgs/${org.orgId}/stores`, org.cashier);
      expect(cashierView.statusCode).toBe(200);
      expect(cashierView.json().items.map((s: { id: string }) => s.id)).toEqual([org.storeId]);
      const ownerView = await call('GET', `/api/orgs/${org.orgId}/stores`, org.owner);
      expect(ownerView.json().items.length).toBeGreaterThan(1);
    });

    it('returns 404 without a role in the store or for an unknown store, and 400 for an invalid id', async () => {
      const stranger = await registerUser(ctx.app);
      expect((await call('GET', `/api/stores/${org.storeId}`, stranger)).statusCode).toBe(404);
      expect((await call('GET', `/api/stores/${randomUUID()}`, org.owner)).statusCode).toBe(404);
      expect((await call('GET', '/api/stores/nao-e-uuid', org.owner)).statusCode).toBe(400);
    });

    it('applies a demotion on the next request', async () => {
      const manager = await registerUser(ctx.app);
      const storeCtx = { organizationId: org.orgId, storeId: org.storeId };
      await ctx.modules.tenancy.service.setStoreMember(storeCtx, manager.userId, 'store_manager');
      const before = await call('PATCH', `/api/stores/${org.storeId}`, manager, {
        name: org.storeName,
      });
      expect(before.statusCode).toBe(200);
      await ctx.modules.tenancy.service.setStoreMember(storeCtx, manager.userId, 'cashier');
      const after = await call('PATCH', `/api/stores/${org.storeId}`, manager, {
        name: org.storeName,
      });
      expect(after.statusCode).toBe(403);
    });
  });
});
