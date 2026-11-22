import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';

/**
 * Isolamento entre inquilinos, GERADO a partir das rotas registadas (ADR 0002).
 *
 * Cada rota da API tem de estar numa de duas listas. Uma rota nova que não esteja
 * em nenhuma faz falhar a suíte: quem a escreve tem de decidir como se isola.
 */
type Call = { url: string; payload?: object };

/** Rotas com recursos de um inquilino: como chamá-las sobre os dados da organização `victim`. */
const TENANT_ROUTES: Record<string, (victim: SeededOrg) => Call> = {
  'GET /api/orgs/:oid': (v) => ({ url: `/api/orgs/${v.orgId}` }),
  'POST /api/orgs/:oid/stores': (v) => ({
    url: `/api/orgs/${v.orgId}/stores`,
    payload: { name: 'Intrusa', slug: 'intrusa' },
  }),
  'GET /api/orgs/:oid/stores': (v) => ({ url: `/api/orgs/${v.orgId}/stores` }),
  'GET /api/stores/:sid': (v) => ({ url: `/api/stores/${v.storeId}` }),
  'PATCH /api/stores/:sid': (v) => ({
    url: `/api/stores/${v.storeId}`,
    payload: { name: 'Mudada' },
  }),
};

/** Rotas sem dados de um inquilino, e porquê. */
const NOT_TENANT_SCOPED: Record<string, string> = {
  'GET /api/health': 'plataforma',
  'GET /api/ready': 'plataforma',
  'POST /api/auth/register': 'cria uma pessoa, sem inquilino',
  'POST /api/auth/login': 'sessão da própria pessoa',
  'POST /api/auth/logout': 'sessão da própria pessoa',
  'GET /api/auth/me': 'só os papéis de quem pede',
  'POST /api/orgs': 'cria um inquilino novo',
};

describe('isolamento entre inquilinos', () => {
  let ctx: TestContext;
  let a: SeededOrg;
  let b: SeededOrg;
  beforeAll(async () => {
    ctx = await buildTestApp();
    ({ a, b } = await seedTwoOrgs(ctx.app, ctx.modules));
  });
  afterAll(async () => {
    await ctx.close();
  });

  const apiRoutes = () =>
    ctx.app.routeTable
      .filter((r) => r.url.startsWith('/api/') && !r.url.startsWith('/api/docs'))
      .filter((r) => r.method !== 'HEAD') // gerados pelo Fastify para cada GET
      .map((r) => `${r.method} ${r.url}`);

  it('todas as rotas da API estão classificadas', () => {
    const unclassified = apiRoutes().filter(
      (key) => !(key in TENANT_ROUTES) && !(key in NOT_TENANT_SCOPED),
    );
    expect(unclassified, 'rotas novas sem entrada no teste de isolamento').toEqual([]);
  });

  it('as listas não têm rotas que já não existem', () => {
    const existing = new Set(apiRoutes());
    const stale = [...Object.keys(TENANT_ROUTES), ...Object.keys(NOT_TENANT_SCOPED)].filter(
      (key) => !existing.has(key),
    );
    expect(stale).toEqual([]);
  });

  describe.each(Object.entries(TENANT_ROUTES))('%s', (key, build) => {
    const method = key.split(' ')[0];
    if (
      method !== 'GET' &&
      method !== 'POST' &&
      method !== 'PATCH' &&
      method !== 'PUT' &&
      method !== 'DELETE'
    ) {
      throw new Error(`Método sem suporte no teste: ${key}`);
    }

    for (const role of ['owner', 'storeManager', 'cashier'] as const) {
      it(`${role} de outra organização → 404, sem dados`, async () => {
        const { url, payload } = build(a);
        const res = await ctx.app.inject({
          method,
          url,
          headers: b[role].headers,
          ...(payload ? { payload } : {}),
        });
        expect(res.statusCode).toBe(404);
        expect(res.body).not.toContain(a.orgName);
        expect(res.body).not.toContain(a.storeName);
      });
    }

    it('o dono da própria organização chega lá (o 404 acima não é por acaso)', async () => {
      const { url, payload } = build(a);
      const res = await ctx.app.inject({
        method,
        url,
        headers: a.owner.headers,
        ...(payload ? { payload } : {}),
      });
      expect(res.statusCode).toBeLessThan(400);
    });
  });
});
