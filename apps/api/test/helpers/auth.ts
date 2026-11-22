import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { App } from '../../src/app.ts';

export const TEST_PASSWORD = 'palavra-passe-de-teste';

export interface LoggedIn {
  userId: string;
  email: string;
  /** Cabeçalho pronto a usar: `{ cookie: 'comanda_session=…' }`. */
  headers: { cookie: string };
}

function sessionHeader(res: { cookies: { name: string; value: string }[] }): { cookie: string } {
  const cookie = res.cookies.find((c) => c.name === 'comanda_session');
  expect(cookie, 'a resposta devia trazer o cookie de sessão').toBeDefined();
  return { cookie: `comanda_session=${cookie?.value ?? ''}` };
}

/** Regista uma pessoa nova (email único) e devolve a sessão aberta. */
export async function registerUser(app: App, name = 'Pessoa de teste'): Promise<LoggedIn> {
  const email = `${randomUUID()}@teste.comanda`;
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, password: TEST_PASSWORD, name },
  });
  expect(res.statusCode, res.body).toBe(201);
  return { userId: res.json().user.id, email, headers: sessionHeader(res) };
}

/** Abre uma sessão nova para uma conta que já existe. */
export async function loginAs(
  app: App,
  email: string,
  password = TEST_PASSWORD,
): Promise<LoggedIn> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email, password },
  });
  expect(res.statusCode, res.body).toBe(200);
  return { userId: res.json().user.id, email, headers: sessionHeader(res) };
}
