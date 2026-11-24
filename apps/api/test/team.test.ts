import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAs, registerUser, TEST_PASSWORD, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedOrg, type SeededOrg } from './helpers/seed.ts';
import { openStream, type TestStream } from './helpers/sse.ts';

/** Uma pessoa com um email escolhido (o convite fica preso ao email). */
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

describe('equipa: convites, membros e sessões', () => {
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

  describe('convites', () => {
    it('o gerente convida uma caixa; a pessoa vê o resumo, aceita e fica com o papel', async () => {
      const email = `${randomUUID()}@exemplo.pt`;
      const created = await inviteToStore(org.storeManager, email, 'cashier');
      expect(created.statusCode, created.body).toBe(201);
      expect(created.json().path).toMatch(/^\/invite\/[A-Za-z0-9_-]{43}$/);
      const token = tokenOf(created);

      const summary = await ctx.app.inject({ method: 'GET', url: `/api/invites/${token}` });
      expect(summary.statusCode).toBe(200);
      expect(summary.json()).toMatchObject({ storeName: org.storeName, role: 'cashier' });
      // O resumo nunca revela o email convidado.
      expect(summary.body).not.toContain(email);

      const person = await registerWithEmail(ctx.app, email);
      const res = await accept(token, person);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().stores).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: org.storeId, role: 'cashier' })]),
      );
      // Sessão NOVA ao aceitar (contra a fixação de sessão); a antiga deixa de valer.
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

    it('só a conta com o email convidado aceita (403); o email não distingue maiúsculas', async () => {
      const email = `${randomUUID()}@exemplo.pt`;
      const token = tokenOf(await inviteToStore(org.storeManager, email.toUpperCase(), 'kitchen'));
      const intruder = await registerUser(ctx.app, 'Intrusa');
      expect((await accept(token, intruder)).statusCode).toBe(403);
      const person = await registerWithEmail(ctx.app, email);
      expect((await accept(token, person)).statusCode).toBe(200);
    });

    it('usado → 410; dois cliques ao mesmo tempo → um 200 e um 410', async () => {
      const email = `${randomUUID()}@exemplo.pt`;
      const token = tokenOf(await inviteToStore(org.storeManager, email, 'kitchen'));
      const person = await registerWithEmail(ctx.app, email);
      const both = await Promise.all([accept(token, person), accept(token, person)]);
      expect(both.map((r) => r.statusCode).sort()).toEqual([200, 410]);
      expect(
        (await ctx.app.inject({ method: 'GET', url: `/api/invites/${token}` })).statusCode,
      ).toBe(410);
    });

    it('expirado (72 h) → 410; token desconhecido → 404; token mal formado → 400', async () => {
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

    it('aceitar exige sessão (401)', async () => {
      const token = tokenOf(await inviteToStore(org.storeManager, 'x@exemplo.pt', 'kitchen'));
      expect((await accept(token, { headers: {} })).statusCode).toBe(401);
    });

    it('um gerente de loja só convida para caixa ou cozinha (403); o dono para tudo', async () => {
      expect(
        (await inviteToStore(org.storeManager, 'g@exemplo.pt', 'store_manager')).statusCode,
      ).toBe(403);
      expect((await inviteToStore(org.owner, 'g@exemplo.pt', 'store_manager')).statusCode).toBe(
        201,
      );
      // A caixa não gere a equipa; outra organização nem vê a loja.
      expect((await inviteToStore(org.cashier, 'c@exemplo.pt', 'kitchen')).statusCode).toBe(403);
      expect((await inviteToStore(other.owner, 'c@exemplo.pt', 'kitchen')).statusCode).toBe(404);
    });

    it('convite para a organização: o dono convida um gestor de menu', async () => {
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
      // O gerente de loja não convida para a organização (403: tem papel numa loja dela).
      const byManager = await ctx.app.inject({
        method: 'POST',
        url: `/api/orgs/${org.orgId}/invites`,
        headers: org.storeManager.headers,
        payload: { email, role: 'analyst' },
      });
      expect(byManager.statusCode).toBe(403);
    });
  });

  describe('membros e remoção', () => {
    /** Uma caixa nova na loja, pelo caminho do convite. */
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

    it('a lista da loja tem nomes, emails e papéis', async () => {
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

    it('removida: perde o acesso no pedido seguinte, e a ligação em tempo real cai já', async () => {
      const cashier = await newCashier();
      const pos = await stream(`/api/stores/${org.storeId}/stream?channels=pos`, cashier.headers);
      expect(pos.status).toBe(200);

      expect((await removeFromStore(org.storeManager, cashier.userId)).statusCode).toBe(204);
      // A ligação fecha-se (o fluxo acaba)...
      await expect.poll(() => pos.ended(), { timeout: 3000 }).toBe(true);
      // ...e ao religar, a abertura volta a autorizar: já não tem papel na loja.
      const again = await stream(`/api/stores/${org.storeId}/stream?channels=pos`, cashier.headers);
      expect(again.status).toBe(404);
      const queues = await ctx.app.inject({
        method: 'GET',
        url: `/api/stores/${org.storeId}/pos`,
        headers: cashier.headers,
      });
      expect(queues.statusCode).toBe(404);
      // A sessão continua: a pessoa pode ter papéis noutros sítios.
      const me = await ctx.app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: cashier.headers,
      });
      expect(me.statusCode).toBe(200);
    });

    it('remover de uma loja não fecha as ligações dessa pessoa noutra organização', async () => {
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

    it('um gerente de loja não remove outro gerente (403); sem papel → 404', async () => {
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

    it('a organização nunca fica sem dono (422)', async () => {
      const res = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/orgs/${org.orgId}/members/${org.owner.userId}`,
        headers: org.owner.headers,
      });
      expect(res.statusCode).toBe(422);
    });

    it('convidar, aceitar e remover ficam na auditoria da loja', async () => {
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

  describe('sessões', () => {
    it('lista as minhas sessões, com a atual marcada; termina as outras', async () => {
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
      // A primeira sessão (outro "dispositivo") deixou de valer; a atual continua.
      expect(
        (await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: person.headers }))
          .statusCode,
      ).toBe(401);
      expect(
        (await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: second.headers }))
          .statusCode,
      ).toBe(200);
    });

    it('terminar uma sessão fecha as ligações em tempo real abertas com ela', async () => {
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

    it('não se termina a sessão de outra pessoa (404); sem sessão → 401', async () => {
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

    it('terminar a sessão deste browser apaga também o cookie', async () => {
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
