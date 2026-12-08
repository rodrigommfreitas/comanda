import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAs, registerUser, TEST_PASSWORD } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';

describe('accounts and session', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await buildTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });

  const me = (headers?: { cookie: string }) =>
    ctx.app.inject({ method: 'GET', url: '/api/auth/me', ...(headers ? { headers } : {}) });

  it('returns 201 on register with an httpOnly, SameSite=Lax cookie and an open session', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'Ana@Exemplo.PT', password: TEST_PASSWORD, name: ' Ana ' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      user: {
        id: expect.any(String),
        email: 'ana@exemplo.pt',
        name: 'Ana',
        createdAt: expect.any(String),
      },
      organizations: [],
      stores: [],
    });
    expect(res.body).not.toContain('passwordHash');
    const cookie = res.cookies.find((c) => c.name === 'comanda_session');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.secure).toBeFalsy(); // only in production

    const again = await me({ cookie: `comanda_session=${cookie?.value}` });
    expect(again.statusCode).toBe(200);
  });

  it('returns 409 for a repeated email, case included', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'ANA@exemplo.pt', password: TEST_PASSWORD, name: 'Outra' },
    });
    expect(res.statusCode).toBe(409);
  });

  it('returns 400 for a short password or a role in the body (mass assignment)', async () => {
    const short = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'b@exemplo.pt', password: '123', name: 'B' },
    });
    expect(short.statusCode).toBe(400);
    const withRole = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'c@exemplo.pt', password: TEST_PASSWORD, name: 'C', role: 'org_owner' },
    });
    expect(withRole.statusCode).toBe(400);
  });

  it('stores only the scrypt hash and the token SHA-256 in the database', async () => {
    const user = await registerUser(ctx.app);
    const token = user.headers.cookie.split('=')[1] ?? '';
    const db = mongoose.connection.db;
    const stored = await db?.collection('users').findOne({ email: user.email });
    expect(stored?.passwordHash).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    const sessions = await db?.collection('sessions').find({ userId: user.userId }).toArray();
    expect(sessions).toHaveLength(1);
    expect(sessions?.[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(sessions)).not.toContain(token);
  });

  it('returns the same 401 for an unknown email and a wrong password', async () => {
    const user = await registerUser(ctx.app);
    const wrong = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: user.email, password: 'errada-errada' },
    });
    const unknown = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'ninguem@exemplo.pt', password: 'errada-errada' },
    });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json().message).toBe(unknown.json().message);
  });

  it('returns 401 on me without a cookie or with a made-up one', async () => {
    expect((await me()).statusCode).toBe(401);
    expect((await me({ cookie: 'comanda_session=inventado' })).statusCode).toBe(401);
  });

  it('replaces the previous session of the same browser on login (session fixation)', async () => {
    const user = await registerUser(ctx.app);
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: user.headers,
      payload: { email: user.email, password: TEST_PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    expect((await me(user.headers)).statusCode).toBe(401);
  });

  it('returns 204 on logout and the cookie stops working; also 204 without a session', async () => {
    const user = await loginAs(ctx.app, (await registerUser(ctx.app)).email);
    const out = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: user.headers,
    });
    expect(out.statusCode).toBe(204);
    expect((await me(user.headers)).statusCode).toBe(401);
    const again = await ctx.app.inject({ method: 'POST', url: '/api/auth/logout' });
    expect(again.statusCode).toBe(204);
  });

  it('returns 403 for a mutation from another origin (CSRF)', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'https://atacante.example' },
      payload: { email: 'a@exemplo.pt', password: 'x' },
    });
    expect(res.statusCode).toBe(403);
    const allowed = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { origin: 'http://localhost:8080' },
    });
    expect(allowed.statusCode).toBe(204);
  });
});

describe('login attempt limit', () => {
  it('returns 429 in the ApiError format once the limit is passed', async () => {
    const ctx = await buildTestApp({ env: { LOGIN_RATE_LIMIT_MAX: '2' } });
    try {
      const attempt = () =>
        ctx.app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'x@exemplo.pt', password: 'errada' },
        });
      expect((await attempt()).statusCode).toBe(401);
      expect((await attempt()).statusCode).toBe(401);
      const blocked = await attempt();
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json()).toMatchObject({ statusCode: 429, requestId: expect.any(String) });
      // Another account, from the same IP, is not blocked (the limit is per IP and email).
      const other = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'outra@exemplo.pt', password: 'errada' },
      });
      expect(other.statusCode).toBe(401);
    } finally {
      await ctx.close();
    }
  });
});
