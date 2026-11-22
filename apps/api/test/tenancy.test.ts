import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerUser } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedOrg, type SeededOrg } from './helpers/seed.ts';

describe('organizações e lojas', () => {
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
    it('sem sessão → 401', async () => {
      expect(
        (await call('POST', '/api/orgs', undefined, { name: 'X', slug: 'xx' })).statusCode,
      ).toBe(401);
    });

    it('cria e quem cria fica dono (visível no me)', async () => {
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

    it('slug repetido → 409; slug inválido → 400', async () => {
      const user = await registerUser(ctx.app);
      expect(
        (await call('POST', '/api/orgs', user, { name: 'Y', slug: org.orgSlug })).statusCode,
      ).toBe(409);
      expect(
        (await call('POST', '/api/orgs', user, { name: 'Y', slug: 'Com Espaços' })).statusCode,
      ).toBe(400);
    });
  });

  describe('lojas', () => {
    it('o dono cria uma loja com os valores por omissão', async () => {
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

    it('fuso inexistente → 422; slug repetido na organização → 409', async () => {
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

    it('organizationId no corpo → 400 (o inquilino vem da identidade)', async () => {
      const res = await call('POST', `/api/orgs/${org.orgId}/stores`, org.owner, {
        name: 'X',
        slug: 'x-mass',
        organizationId: randomUUID(),
      });
      expect(res.statusCode).toBe(400);
    });

    it('o gerente de loja não cria lojas → 403', async () => {
      const res = await call('POST', `/api/orgs/${org.orgId}/stores`, org.storeManager, {
        name: 'X',
        slug: 'x-gerente',
      });
      expect(res.statusCode).toBe(403);
    });

    it('o gerente altera a sua loja; o caixa não → 403', async () => {
      const ok = await call('PATCH', `/api/stores/${org.storeId}`, org.storeManager, {
        orderPrefix: 'B',
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().orderPrefix).toBe('B');
      const denied = await call('PATCH', `/api/stores/${org.storeId}`, org.cashier, { name: 'X' });
      expect(denied.statusCode).toBe(403);
    });

    it('o slug não se altera, e um PATCH vazio é inválido → 400', async () => {
      expect(
        (await call('PATCH', `/api/stores/${org.storeId}`, org.owner, { slug: 'novo' })).statusCode,
      ).toBe(400);
      expect((await call('PATCH', `/api/stores/${org.storeId}`, org.owner, {})).statusCode).toBe(
        400,
      );
    });

    it('o caixa só vê a sua loja; o dono vê todas', async () => {
      const cashierView = await call('GET', `/api/orgs/${org.orgId}/stores`, org.cashier);
      expect(cashierView.statusCode).toBe(200);
      expect(cashierView.json().items.map((s: { id: string }) => s.id)).toEqual([org.storeId]);
      const ownerView = await call('GET', `/api/orgs/${org.orgId}/stores`, org.owner);
      expect(ownerView.json().items.length).toBeGreaterThan(1);
    });

    it('sem papel na loja → 404; loja inexistente → 404; id inválido → 400', async () => {
      const stranger = await registerUser(ctx.app);
      expect((await call('GET', `/api/stores/${org.storeId}`, stranger)).statusCode).toBe(404);
      expect((await call('GET', `/api/stores/${randomUUID()}`, org.owner)).statusCode).toBe(404);
      expect((await call('GET', '/api/stores/nao-e-uuid', org.owner)).statusCode).toBe(400);
    });

    it('uma despromoção tem efeito no pedido seguinte', async () => {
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
