import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PRINCIPALS_CHANNEL, revokedKey } from '../src/platform/identity/index.ts';
import { MemoryMailer } from '../src/platform/mail/index.ts';
import { loginAs, registerUser, TEST_PASSWORD } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';

const NEW_PASSWORD = 'uma-palavra-passe-nova';

describe('recuperar a palavra-passe', () => {
  let ctx: TestContext;
  let mailer: MemoryMailer;

  beforeAll(async () => {
    ctx = await buildTestApp();
    // Sem SMTP_URL nos testes: os emails ficam em memória.
    if (!(ctx.modules.mailer instanceof MemoryMailer)) throw new Error('esperava o MemoryMailer');
    mailer = ctx.modules.mailer;
  });
  afterAll(async () => {
    await ctx.close();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Pede o link e devolve o token que veio no email. */
  async function requestToken(email: string): Promise<string> {
    const mail = mailer.next(email);
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset',
      payload: { email },
    });
    expect(res.statusCode, res.body).toBe(202);
    const { text } = await mail;
    const token = /\/reset-password#token=([A-Za-z0-9_-]{43})$/m.exec(text)?.[1];
    expect(token, text).toBeDefined();
    return token ?? '';
  }

  const confirm = (token: string, password = NEW_PASSWORD) =>
    ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset/confirm',
      payload: { token, password },
    });

  it('o link vem por email, com o PUBLIC_URL e o token no fragmento', async () => {
    const person = await registerUser(ctx.app, 'Inês');
    const mail = mailer.next(person.email);
    // A procura ignora maiúsculas (o email fica guardado em minúsculas).
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset',
      payload: { email: person.email.toUpperCase() },
    });
    expect(res.statusCode, res.body).toBe(202);
    const { subject, text, to } = await mail;
    expect(to).toBe(person.email);
    expect(subject).toBe('Recuperar a palavra-passe do Comanda');
    expect(text).toContain('Olá, Inês.');
    expect(text).toMatch(/^http:\/\/localhost:8080\/reset-password#token=[A-Za-z0-9_-]{43}$/m);
  });

  it('um email desconhecido tem a mesma resposta (202) e não envia nada', async () => {
    const before = mailer.sent.length;
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset',
      payload: { email: 'ninguem@teste.comanda' },
    });
    expect(res.statusCode).toBe(202);
    expect(res.body).toBe('null'); // o mesmo corpo que para uma conta que existe
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mailer.sent.length).toBe(before);
  });

  it('a palavra-passe muda, todas as sessões terminam e chega o aviso', async () => {
    const person = await registerUser(ctx.app);
    const other = await loginAs(ctx.app, person.email); // outra sessão (outro aparelho)
    const revoked: string[] = [];
    const stop = ctx.bus.subscribe(PRINCIPALS_CHANNEL, (event) => {
      const key = revokedKey(event);
      if (key) revoked.push(key);
    });

    const token = await requestToken(person.email);
    const notice = mailer.next(person.email);
    const res = await confirm(token);
    expect(res.statusCode, res.body).toBe(204);
    expect((await notice).subject).toBe('A sua palavra-passe do Comanda foi alterada');

    // As duas sessões deixaram de valer, e as suas ligações SSE fecham.
    for (const who of [person, other]) {
      const me = await ctx.app.inject({ url: '/api/auth/me', headers: who.headers });
      expect(me.statusCode).toBe(401);
    }
    expect(revoked).toHaveLength(2);
    expect(revoked.every((key) => key.startsWith('session:'))).toBe(true);
    stop();

    // A antiga já não entra; a nova sim.
    const old = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: person.email, password: TEST_PASSWORD },
    });
    expect(old.statusCode).toBe(401);
    await loginAs(ctx.app, person.email, NEW_PASSWORD);
  });

  it('o link é de uso único, e só o último pedido vale', async () => {
    const person = await registerUser(ctx.app);
    const first = await requestToken(person.email);
    const second = await requestToken(person.email);
    expect((await confirm(first)).statusCode).toBe(410); // o pedido novo apagou-o
    expect((await confirm(second)).statusCode).toBe(204);
    const again = await confirm(second, 'outra-palavra-passe');
    expect(again.statusCode).toBe(410);
    expect(again.json().message).toBe('Este link já não é válido. Peça um novo.');
    // Um token que nunca existiu tem a mesma resposta.
    expect((await confirm('A'.repeat(43))).statusCode).toBe(410);
  });

  it('o link expira ao fim de 30 minutos', async () => {
    const person = await registerUser(ctx.app);
    const token = await requestToken(person.email);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    expect((await confirm(token)).statusCode).toBe(410);
    vi.useRealTimers();
    await loginAs(ctx.app, person.email); // a palavra-passe ficou como estava
  });

  it('dois cliques ao mesmo tempo: só um muda a palavra-passe', async () => {
    const person = await registerUser(ctx.app);
    const token = await requestToken(person.email);
    const results = await Promise.all([
      confirm(token, 'primeira-nova'),
      confirm(token, 'segunda-nova'),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([204, 410]);
  });

  it('validação: token mal formado, palavra-passe curta, campos a mais → 400', async () => {
    expect((await confirm('curto')).statusCode).toBe(400);
    expect((await confirm('A'.repeat(43), 'curta')).statusCode).toBe(400);
    const extra = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset',
      payload: { email: 'a@teste.comanda', userId: 'x' },
    });
    expect(extra.statusCode).toBe(400);
  });
});

describe('limite dos pedidos de recuperação', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await buildTestApp({ env: { PASSWORD_RESET_RATE_LIMIT_MAX: '2' } });
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('por IP e email, por hora: o terceiro dá 429, outro email não', async () => {
    const ask = (email: string) =>
      ctx.app.inject({ method: 'POST', url: '/api/auth/password-reset', payload: { email } });
    expect((await ask('alvo@teste.comanda')).statusCode).toBe(202);
    expect((await ask('alvo@teste.comanda')).statusCode).toBe(202);
    expect((await ask('alvo@teste.comanda')).statusCode).toBe(429);
    expect((await ask('outra@teste.comanda')).statusCode).toBe(202);
  });
});
