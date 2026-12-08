import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAs, registerUser, TEST_PASSWORD, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedOrg, type SeededOrg } from './helpers/seed.ts';
import { openStream, type TestStream } from './helpers/sse.ts';

/** A person with a chosen email (the invite is bound to the email). */
async function registerWithEmail(app: TestContext['app'], email: string, name = 'Convidada') {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, password: TEST_PASSWORD, name },
  });
  expect(res.statusCode, res.body).toBe(201);
  const cookie = res.cookies.find((c) => c.name === 'comanda_session');
  return {
    userId: res.json().user.id as string,
    email,
    headers: { cookie: `comanda_session=${cookie?.value ?? ''}` },
  };
}

describe('team: invites, members and sessions', () => {
  let ctx: TestContext;
  let base: string;
  let org: SeededOrg;
  let other: SeededOrg;
  const open: TestStream[] = [];

  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Eq');
    other = await seedOrg(ctx.app, ctx.modules, 'Outra');
    base = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  });
  afterAll(async () => {
    for (const s of open) s.close();
    await ctx.close();
  });

  const inviteToStore = (who: LoggedIn, email: string, role: string) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/invites`,
      headers: who.headers,
      payload: { email, role },
    });
  const tokenOf = (res: { json(): { path: string } }) => res.json().path.split('/').at(-1) ?? '';
  const accept = (token: string, who: { headers: Record<string, string> }) =>
    ctx.app.inject({ method: 'POST', url: `/api/invites/${token}/accept`, headers: who.headers });
  const stream = async (path: string, headers: Record<string, string>) => {
    const s = await openStream(`${base}${path}`, headers);
    open.push(s);
    return s;
  };

  describe('invites', () => {
    it('lets the manager invite a cashier, who sees the summary, accepts and gets the role', async () => {
      const email = `${randomUUID()}@exemplo.pt`;
      const created = await inviteToStore(org.storeManager, email, 'cashier');
      expect(created.statusCode, created.body).toBe(201);
      expect(created.json().path).toMatch(/^\/invite\/[A-Za-z0-9_-]{43}$/);
      const token = tokenOf(created);

      const summary = await ctx.app.inject({ method: 'GET', url: `/api/invites/${token}` });
      expect(summary.statusCode).toBe(200);
      expect(summary.json()).toMatchObject({ storeName: org.storeName, role: 'cashier' });
      // The summary never reveals the invited email.
      expect(summary.body).not.toContain(email);

      const person = await registerWithEmail(ctx.app, email);
      const res = await accept(token, person);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().stores).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: org.storeId, role: 'cashier' })]),
      );
      // A NEW session on accept (against session fixation); the old one stops working.
      const fresh = res.cookies.find((c) => c.name === 'comanda_session')?.value;
      expect(fresh).toBeDefined();
      expect(`comanda_session=${fresh}`).not.toBe(person.headers.cookie);
      const old = await ctx.app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: person.headers,
      });
      expect(old.statusCode).toBe(401);
    });

    it('returns 403 to any account but the invited email (case-insensitive)', async () => {
      const email = `${randomUUID()}@exemplo.pt`;
      const token = tokenOf(await inviteToStore(org.storeManager, email.toUpperCase(), 'kitchen'));
      const intruder = await registerUser(ctx.app, 'Intrusa');
      expect((await accept(token, intruder)).statusCode).toBe(403);
      const person = await registerWithEmail(ctx.app, email);
      expect((await accept(token, person)).statusCode).toBe(200);
    });

    it('returns 410 when used, and one 200 and one 410 for two clicks at the same time', async () => {
      const email = `${randomUUID()}@exemplo.pt`;
      const token = tokenOf(await inviteToStore(org.storeManager, email, 'kitchen'));
      const person = await registerWithEmail(ctx.app, email);
      const both = await Promise.all([accept(token, person), accept(token, person)]);
      expect(both.map((r) => r.statusCode).sort()).toEqual([200, 410]);
      expect(
        (await ctx.app.inject({ method: 'GET', url: `/api/invites/${token}` })).statusCode,
      ).toBe(410);
    });

    it('returns 410 when expired (72 h), 404 for an unknown token and 400 for a malformed one', async () => {
      const email = `${randomUUID()}@exemplo.pt`;
      const created = await inviteToStore(org.storeManager, email, 'kitchen');
      await mongoose.connection
        .collection<{ _id: string; expiresAt: Date }>('invites')
        .updateOne(
          { _id: created.json().id },
          { $set: { expiresAt: new Date(Date.now() - 1000) } },
        );
      const person = await registerWithEmail(ctx.app, email);
      expect((await accept(tokenOf(created), person)).statusCode).toBe(410);
      const unknown = 'A'.repeat(43);
      expect(
        (await ctx.app.inject({ method: 'GET', url: `/api/invites/${unknown}` })).statusCode,
      ).toBe(404);
      expect((await ctx.app.inject({ method: 'GET', url: '/api/invites/curto' })).statusCode).toBe(
        400,
      );
    });

    it('returns 401 when accepting without a session', async () => {
      const token = tokenOf(await inviteToStore(org.storeManager, 'x@exemplo.pt', 'kitchen'));
      expect((await accept(token, { headers: {} })).statusCode).toBe(401);
    });

    it('returns 403 when a store manager invites beyond cashier or kitchen, while the owner invites any role', async () => {
      expect(
        (await inviteToStore(org.storeManager, 'g@exemplo.pt', 'store_manager')).statusCode,
      ).toBe(403);
      expect((await inviteToStore(org.owner, 'g@exemplo.pt', 'store_manager')).statusCode).toBe(
        201,
      );
      // The cashier does not manage the team; another organization does not even see the store.
      expect((await inviteToStore(org.cashier, 'c@exemplo.pt', 'kitchen')).statusCode).toBe(403);
      expect((await inviteToStore(other.owner, 'c@exemplo.pt', 'kitchen')).statusCode).toBe(404);
    });

    it('lets the owner invite a menu manager to the organization', async () => {
      const email = `${randomUUID()}@exemplo.pt`;
      const created = await ctx.app.inject({
        method: 'POST',
        url: `/api/orgs/${org.orgId}/invites`,
        headers: org.owner.headers,
        payload: { email, role: 'menu_manager' },
      });
      expect(created.statusCode, created.body).toBe(201);
      const person = await registerWithEmail(ctx.app, email);
      const res = await accept(tokenOf(created), person);
      expect(res.json().organizations).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: org.orgId, role: 'menu_manager' })]),
      );
      // The store manager cannot invite to the organization (403: they have a role in one of its stores).
      const byManager = await ctx.app.inject({
        method: 'POST',
        url: `/api/orgs/${org.orgId}/invites`,
        headers: org.storeManager.headers,
        payload: { email, role: 'analyst' },
      });
      expect(byManager.statusCode).toBe(403);
    });
  });

  describe('members and removal', () => {
    /** A new cashier in the store, through the invite flow. */
    const newCashier = async () => {
      const email = `${randomUUID()}@exemplo.pt`;
      const token = tokenOf(await inviteToStore(org.storeManager, email, 'cashier'));
      const person = await registerWithEmail(ctx.app, email, 'Caixa Nova');
      const res = await accept(token, person);
      const cookie = res.cookies.find((c) => c.name === 'comanda_session')?.value ?? '';
      return { ...person, headers: { cookie: `comanda_session=${cookie}` } };
    };
    const removeFromStore = (who: LoggedIn, userId: string) =>
      ctx.app.inject({
        method: 'DELETE',
        url: `/api/stores/${org.storeId}/members/${userId}`,
        headers: who.headers,
      });

    it('lists the store members with names, emails and roles', async () => {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/stores/${org.storeId}/members`,
        headers: org.storeManager.headers,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            userId: org.cashier.userId,
            role: 'cashier',
            name: 'Caixa Eq',
          }),
        ]),
      );
    });

    it('removes access on the next request and drops the real-time connection at once', async () => {
      const cashier = await newCashier();
      const pos = await stream(`/api/stores/${org.storeId}/stream?channels=pos`, cashier.headers);
      expect(pos.status).toBe(200);

      expect((await removeFromStore(org.storeManager, cashier.userId)).statusCode).toBe(204);
      // The connection closes (the stream ends)...
      await expect.poll(() => pos.ended(), { timeout: 3000 }).toBe(true);
      // ...and on reconnect, opening authorizes again: there is no role in the store anymore.
      const again = await stream(`/api/stores/${org.storeId}/stream?channels=pos`, cashier.headers);
      expect(again.status).toBe(404);
      const queues = await ctx.app.inject({
        method: 'GET',
        url: `/api/stores/${org.storeId}/pos`,
        headers: cashier.headers,
      });
      expect(queues.statusCode).toBe(404);
      // The session remains: the person may have roles elsewhere.
      const me = await ctx.app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: cashier.headers,
      });
      expect(me.statusCode).toBe(200);
    });

    it('keeps the person’s connections in another organization when removed from a store', async () => {
      const cashier = await newCashier();
      await ctx.modules.tenancy.service.setStoreMember(
        { organizationId: other.orgId, storeId: other.storeId },
        cashier.userId,
        'cashier',
      );
      const elsewhere = await stream(
        `/api/stores/${other.storeId}/stream?channels=pos`,
        cashier.headers,
      );
      const here = await stream(`/api/stores/${org.storeId}/stream?channels=pos`, cashier.headers);
      await removeFromStore(org.storeManager, cashier.userId);
      await expect.poll(() => here.ended(), { timeout: 3000 }).toBe(true);
      await new Promise((r) => setTimeout(r, 100));
      expect(elsewhere.ended()).toBe(false);
    });

    it('returns 403 when a store manager removes another manager, and 404 without a role', async () => {
      const manager2 = await registerUser(ctx.app, 'Gerente 2');
      await ctx.modules.tenancy.service.setStoreMember(
        { organizationId: org.orgId, storeId: org.storeId },
        manager2.userId,
        'store_manager',
      );
      expect((await removeFromStore(org.storeManager, manager2.userId)).statusCode).toBe(403);
      expect((await removeFromStore(org.owner, manager2.userId)).statusCode).toBe(204);
      expect((await removeFromStore(org.owner, manager2.userId)).statusCode).toBe(404);
    });

    it('returns 422 when the organization would be left without an owner', async () => {
      const res = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/orgs/${org.orgId}/members/${org.owner.userId}`,
        headers: org.owner.headers,
      });
      expect(res.statusCode).toBe(422);
    });

    it('records invite, accept and removal in the store audit log', async () => {
      const cashier = await newCashier();
      await removeFromStore(org.storeManager, cashier.userId);
      const audit = await ctx.app.inject({
        method: 'GET',
        url: `/api/stores/${org.storeId}/audit?limit=100`,
        headers: org.storeManager.headers,
      });
      const actions = audit.json().items.map((e: { action: string }) => e.action);
      expect(actions).toEqual(
        expect.arrayContaining(['member.invite', 'member.join', 'member.remove']),
      );
    });
  });

  describe('sessions', () => {
    it('lists my sessions with the current one marked, and ends the others', async () => {
      const person = await registerUser(ctx.app, 'Várias sessões');
      const second = await loginAs(ctx.app, person.email);
      const list = await ctx.app.inject({
        method: 'GET',
        url: '/api/me/sessions',
        headers: second.headers,
      });
      expect(list.json().items).toHaveLength(2);
      expect(list.json().items.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

      const ended = await ctx.app.inject({
        method: 'DELETE',
        url: '/api/me/sessions',
        headers: second.headers,
      });
      expect(ended.statusCode).toBe(204);
      // The first session (another "device") stopped working; the current one remains.
      expect(
        (await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: person.headers }))
          .statusCode,
      ).toBe(401);
      expect(
        (await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: second.headers }))
          .statusCode,
      ).toBe(200);
    });

    it('closes the real-time connections opened with a session when it ends', async () => {
      const kitchen = await registerUser(ctx.app, 'Cozinha Sessões');
      await ctx.modules.tenancy.service.setStoreMember(
        { organizationId: org.orgId, storeId: org.storeId },
        kitchen.userId,
        'kitchen',
      );
      const tablet = await loginAs(ctx.app, kitchen.email);
      const board = await stream(
        `/api/stores/${org.storeId}/stream?channels=board`,
        tablet.headers,
      );
      const sessions = await ctx.app.inject({
        method: 'GET',
        url: '/api/me/sessions',
        headers: kitchen.headers,
      });
      const tabletSession = sessions.json().items.find((s: { current: boolean }) => !s.current).id;
      const res = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/me/sessions/${tabletSession}`,
        headers: kitchen.headers,
      });
      expect(res.statusCode).toBe(204);
      await expect.poll(() => board.ended(), { timeout: 3000 }).toBe(true);
    });

    it('returns 404 when ending another person’s session, and 401 without a session', async () => {
      const a = await registerUser(ctx.app, 'A');
      const b = await registerUser(ctx.app, 'B');
      const bSessions = await ctx.app.inject({
        method: 'GET',
        url: '/api/me/sessions',
        headers: b.headers,
      });
      const bId = bSessions.json().items[0].id;
      const res = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/me/sessions/${bId}`,
        headers: a.headers,
      });
      expect(res.statusCode).toBe(404);
      expect((await ctx.app.inject({ method: 'GET', url: '/api/me/sessions' })).statusCode).toBe(
        401,
      );
    });

    it('also clears the cookie when ending this browser’s session', async () => {
      const person = await registerUser(ctx.app, 'Esta sessão');
      const list = await ctx.app.inject({
        method: 'GET',
        url: '/api/me/sessions',
        headers: person.headers,
      });
      const res = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/me/sessions/${list.json().items[0].id}`,
        headers: person.headers,
      });
      expect(res.statusCode).toBe(204);
      expect(res.cookies.find((c) => c.name === 'comanda_session')?.value).toBe('');
    });
  });
});
