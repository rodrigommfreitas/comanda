import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { orderBody, seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';

/**
 * Isolamento entre inquilinos, GERADO a partir das rotas registadas (ADR 0002).
 *
 * Cada rota da API tem de estar numa de duas listas. Uma rota nova que não esteja
 * em nenhuma faz falhar a suíte: quem a escreve tem de decidir como se isola.
 */
type Call = { url: string; payload?: object; headers?: Record<string, string> };

/** Rotas com recursos de um inquilino: como chamá-las sobre os dados da organização `victim`. */
const TENANT_ROUTES: Record<string, (victim: SeededOrg) => Call> = {
  'GET /api/orgs/:oid': (v) => ({ url: `/api/orgs/${v.orgId}` }),
  'PATCH /api/orgs/:oid': (v) => ({
    url: `/api/orgs/${v.orgId}`,
    payload: { managersCanDisableProducts: true },
  }),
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

  // catálogo
  'GET /api/orgs/:oid/categories': (v) => ({ url: `/api/orgs/${v.orgId}/categories` }),
  'POST /api/orgs/:oid/categories': (v) => ({
    url: `/api/orgs/${v.orgId}/categories`,
    payload: { name: 'Intrusa' },
  }),
  'PATCH /api/orgs/:oid/categories/:cid': (v) => ({
    url: `/api/orgs/${v.orgId}/categories/${v.catalog.categoryId}`,
    payload: { name: 'Hambúrgueres' },
  }),
  'DELETE /api/orgs/:oid/categories/:cid': (v) => ({
    url: `/api/orgs/${v.orgId}/categories/${v.catalog.categoryId}`,
  }),
  'GET /api/orgs/:oid/station-types': (v) => ({ url: `/api/orgs/${v.orgId}/station-types` }),
  'POST /api/orgs/:oid/station-types': (v) => ({
    url: `/api/orgs/${v.orgId}/station-types`,
    payload: { name: 'X' },
  }),
  'PATCH /api/orgs/:oid/station-types/:id': (v) => ({
    url: `/api/orgs/${v.orgId}/station-types/${v.catalog.stationTypeId}`,
    payload: { name: 'Grelhador' },
  }),
  'DELETE /api/orgs/:oid/station-types/:id': (v) => ({
    url: `/api/orgs/${v.orgId}/station-types/${v.catalog.stationTypeId}`,
  }),
  'GET /api/orgs/:oid/price-lists': (v) => ({ url: `/api/orgs/${v.orgId}/price-lists` }),
  'POST /api/orgs/:oid/price-lists': (v) => ({
    url: `/api/orgs/${v.orgId}/price-lists`,
    payload: { name: 'X' },
  }),
  'PATCH /api/orgs/:oid/price-lists/:id': (v) => ({
    url: `/api/orgs/${v.orgId}/price-lists/${v.catalog.priceListId}`,
    payload: { name: 'Tabela' },
  }),
  'PUT /api/stores/:sid/price-list': (v) => ({
    url: `/api/stores/${v.storeId}/price-list`,
    payload: { priceListId: v.catalog.priceListId },
  }),
  'GET /api/orgs/:oid/products': (v) => ({ url: `/api/orgs/${v.orgId}/products` }),
  'POST /api/orgs/:oid/products': (v) => ({
    url: `/api/orgs/${v.orgId}/products`,
    payload: {
      categoryId: v.catalog.categoryId,
      name: 'Intruso',
      allergens: [],
      productionMode: 'no_kitchen',
      optionGroups: [],
    },
  }),
  'GET /api/orgs/:oid/products/:pid': (v) => ({
    url: `/api/orgs/${v.orgId}/products/${v.catalog.productId}`,
  }),
  'PUT /api/orgs/:oid/products/:pid': (v) => ({
    url: `/api/orgs/${v.orgId}/products/${v.catalog.productId}`,
    payload: {
      categoryId: v.catalog.categoryId,
      name: v.catalog.productName,
      allergens: [],
      productionMode: 'made_to_order',
      stationTypeId: v.catalog.stationTypeId,
      optionGroups: [],
    },
  }),
  'DELETE /api/orgs/:oid/products/:pid': (v) => ({
    url: `/api/orgs/${v.orgId}/products/${v.catalog.productId}`,
  }),
  'PUT /api/orgs/:oid/products/:pid/prices': (v) => ({
    url: `/api/orgs/${v.orgId}/products/${v.catalog.productId}/prices`,
    payload: { prices: [{ priceListId: v.catalog.priceListId, cents: 1 }], options: [] },
  }),
  // O intruso tem 404 antes de o corpo ser lido como imagem (os bytes não interessam).
  'PUT /api/orgs/:oid/products/:pid/image': (v) => ({
    url: `/api/orgs/${v.orgId}/products/${v.catalog.productId}/image`,
    payload: Buffer.from('não é uma imagem'),
    headers: { 'content-type': 'image/png' },
  }),
  'DELETE /api/orgs/:oid/products/:pid/image': (v) => ({
    url: `/api/orgs/${v.orgId}/products/${v.catalog.productId}/image`,
  }),
  'GET /api/orgs/:oid/menu-versions': (v) => ({ url: `/api/orgs/${v.orgId}/menu-versions` }),
  'POST /api/orgs/:oid/menu-versions': (v) => ({ url: `/api/orgs/${v.orgId}/menu-versions` }),
  // A versão do seed está em vigor: o dono recebe 409 (regra), o intruso 404 (acesso).
  'POST /api/orgs/:oid/menu-versions/:vid/cancel': (v) => ({
    url: `/api/orgs/${v.orgId}/menu-versions/${v.catalog.versionId}/cancel`,
  }),
  'POST /api/orgs/:oid/menu-versions/:vid/restore': (v) => ({
    url: `/api/orgs/${v.orgId}/menu-versions/${v.catalog.versionId}/restore`,
  }),
  'GET /api/stores/:sid/reports/summary': (v) => ({
    url: `/api/stores/${v.storeId}/reports/summary?from=2026-01-01&to=2026-01-31`,
  }),
  'GET /api/orgs/:oid/reports/summary': (v) => ({
    url: `/api/orgs/${v.orgId}/reports/summary?from=2026-01-01&to=2026-01-31`,
  }),
  'GET /api/orgs/:oid/menu-diff': (v) => ({
    url: `/api/orgs/${v.orgId}/menu-diff?from=${v.catalog.versionId}&to=draft`,
  }),
  'GET /api/orgs/:oid/menu-preview': (v) => ({
    url: `/api/orgs/${v.orgId}/menu-preview?store=${v.storeId}`,
  }),

  // pedidos e cozinha
  'GET /api/orders/:id': (v) => ({ url: `/api/orders/${v.order.id}` }),
  'GET /api/stores/:sid/stations': (v) => ({ url: `/api/stores/${v.storeId}/stations` }),
  'GET /api/stores/:sid/kitchen': (v) => ({
    url: `/api/stores/${v.storeId}/kitchen?station=${v.catalog.stationTypeId}`,
  }),
  'GET /api/stores/:sid/volume': (v) => ({
    url: `/api/stores/${v.storeId}/volume?station=${v.catalog.stationTypeId}`,
  }),
  'GET /api/stores/:sid/assembly': (v) => ({ url: `/api/stores/${v.storeId}/assembly` }),
  'GET /api/stores/:sid/board': (v) => ({ url: `/api/stores/${v.storeId}/board` }),
  'POST /api/orders/:id/tickets/:stationTypeId/transitions': (v) => ({
    url: `/api/orders/${v.order.id}/tickets/${v.catalog.stationTypeId}/transitions`,
    payload: { action: 'start' },
  }),
  'POST /api/orders/:id/transitions': (v) => ({
    url: `/api/orders/${v.order.id}/transitions`,
    payload: { action: 'ready' },
  }),

  // equipa
  'GET /api/orgs/:oid/members': (v) => ({ url: `/api/orgs/${v.orgId}/members` }),
  'POST /api/orgs/:oid/invites': (v) => ({
    url: `/api/orgs/${v.orgId}/invites`,
    payload: { email: 'intruso@exemplo.pt', role: 'analyst' },
  }),
  // O próprio dono: o caso positivo dá 422 (último dono), que prova que passou a guarda.
  'DELETE /api/orgs/:oid/members/:uid': (v) => ({
    url: `/api/orgs/${v.orgId}/members/${v.owner.userId}`,
  }),
  'GET /api/stores/:sid/members': (v) => ({ url: `/api/stores/${v.storeId}/members` }),
  'POST /api/stores/:sid/invites': (v) => ({
    url: `/api/stores/${v.storeId}/invites`,
    payload: { email: 'intruso@exemplo.pt', role: 'cashier' },
  }),
  'DELETE /api/stores/:sid/members/:uid': (v) => ({
    url: `/api/stores/${v.storeId}/members/${v.cashier.userId}`,
  }),

  // gerente: lista, reembolsos e auditoria
  'GET /api/stores/:sid/orders': (v) => ({ url: `/api/stores/${v.storeId}/orders` }),
  'POST /api/orders/:id/refunds': (v) => ({
    url: `/api/orders/${v.order.id}/refunds`,
    payload: { amountCents: 1, reason: 'Teste de isolamento' },
  }),
  'GET /api/orgs/:oid/audit': (v) => ({ url: `/api/orgs/${v.orgId}/audit` }),
  'GET /api/stores/:sid/audit': (v) => ({ url: `/api/stores/${v.storeId}/audit` }),

  // caixa
  'GET /api/stores/:sid/pos': (v) => ({ url: `/api/stores/${v.storeId}/pos` }),
  'POST /api/stores/:sid/pos/orders': (v) => ({
    url: `/api/stores/${v.storeId}/pos/orders`,
    payload: orderBody(v.catalog),
    headers: { 'idempotency-key': randomUUID() },
  }),
  'POST /api/orders/:id/counter-payments': (v) => ({
    url: `/api/orders/${v.order.id}/counter-payments`,
    payload: { method: 'card' },
  }),

  // disponibilidade e dispositivos
  'GET /api/stores/:sid/availability': (v) => ({ url: `/api/stores/${v.storeId}/availability` }),
  'PUT /api/stores/:sid/availability/:productId': (v) => ({
    url: `/api/stores/${v.storeId}/availability/${v.catalog.productId}`,
    payload: { soldOut: false },
  }),
  'PUT /api/stores/:sid/products/:productId/enabled': (v) => ({
    url: `/api/stores/${v.storeId}/products/${v.catalog.productId}/enabled`,
    payload: { enabled: true },
  }),
  'POST /api/stores/:sid/devices': (v) => ({
    url: `/api/stores/${v.storeId}/devices`,
    payload: { userCode: v.pendingScreen.userCode, kind: 'board', name: 'Intruso' },
  }),
  'GET /api/stores/:sid/devices': (v) => ({ url: `/api/stores/${v.storeId}/devices` }),
  'DELETE /api/stores/:sid/devices/:id': (v) => ({
    url: `/api/stores/${v.storeId}/devices/${v.device.deviceId}`,
  }),
};

/**
 * Ligações SSE: aqui só se testa o intruso (404 antes de abrir). Quem tem acesso fica
 * com uma ligação que nunca acaba, por isso o caso positivo está em realtime.test.ts.
 */
const STREAM_ROUTES: Record<string, (victim: SeededOrg) => string> = {
  'GET /api/stores/:sid/stream': (v) => `/api/stores/${v.storeId}/stream?channels=board`,
  'GET /api/orders/:id/stream': (v) => `/api/orders/${v.order.id}/stream`,
};

/** Rotas sem dados de um inquilino, e porquê. */
const NOT_TENANT_SCOPED: Record<string, string> = {
  'GET /api/health': 'plataforma',
  'GET /api/ready': 'plataforma',
  'POST /api/auth/register': 'cria uma pessoa, sem inquilino',
  'POST /api/auth/login': 'sessão da própria pessoa',
  'POST /api/auth/logout': 'sessão da própria pessoa',
  'POST /api/auth/password-reset': 'só envia um link para o email indicado (sempre 202)',
  'POST /api/auth/password-reset/confirm':
    'só com o token do email (testado em password-reset.test.ts)',
  'GET /api/auth/me': 'só os papéis de quem pede',
  'POST /api/orgs': 'cria um inquilino novo',
  'GET /api/images/:imageId/:file':
    'público: as fotos do menu publicado; o id é aleatório e não diz de que organização é',
  'GET /api/menus/:orgSlug/:storeSlug':
    'público: o inquilino vem do endereço, e só sai o menu publicado',
  'POST /api/stores/:sid/orders':
    'público: qualquer cliente pede em qualquer loja; o inquilino vem da loja',
  'POST /api/orders/:id/payments':
    'só com o cookie do próprio pedido, nunca com um papel (testado em payments.test.ts)',
  'POST /api/payments/webhooks/:provider':
    'fornecedor (simulado ou Stripe): autenticado pela assinatura HMAC sobre o corpo em bruto',
  'GET /api/fake-provider/intents/:intentId': 'página do fornecedor simulado',
  'POST /api/fake-provider/intents/:intentId/decision': 'página do fornecedor simulado',
  'POST /api/devices/pairings': 'um ecrã ainda sem loja pede um código',
  'POST /api/devices/pairings/claim':
    'só com o segredo do próprio ecrã (testado em devices.test.ts)',
  'GET /api/devices/me': 'só o próprio dispositivo',
  'GET /api/devices/pairings/stream':
    'só com o segredo do próprio ecrã (testado em realtime.test.ts)',
  'GET /api/stores/:sid/menu': 'público: o mesmo menu publicado, pelo id da loja',
  'GET /api/me/sessions': 'só as sessões de quem pede',
  'GET /api/me/orders':
    'os pedidos de quem pede, em todas as cadeias: o filtro é a conta da sessão (testado em accounts.test.ts)',
  'DELETE /api/me': 'só a conta de quem pede, com a palavra-passe',
  'DELETE /api/me/sessions': 'só as sessões de quem pede',
  'DELETE /api/me/sessions/:id': 'só uma sessão de quem pede (a de outro → 404, em team.test.ts)',
  'GET /api/invites/:token': 'só com o token do convite (testado em team.test.ts)',
  'POST /api/invites/:token/accept':
    'só com o token E a conta do email convidado (testado em team.test.ts)',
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
      (key) => !(key in TENANT_ROUTES) && !(key in NOT_TENANT_SCOPED) && !(key in STREAM_ROUTES),
    );
    expect(unclassified, 'rotas novas sem entrada no teste de isolamento').toEqual([]);
  });

  it('as listas não têm rotas que já não existem', () => {
    const existing = new Set(apiRoutes());
    const stale = [
      ...Object.keys(TENANT_ROUTES),
      ...Object.keys(NOT_TENANT_SCOPED),
      ...Object.keys(STREAM_ROUTES),
    ].filter((key) => !existing.has(key));
    expect(stale).toEqual([]);
  });

  describe.each(Object.entries(STREAM_ROUTES))('%s', (_key, build) => {
    for (const role of ['owner', 'storeManager', 'cashier', 'device'] as const) {
      it(`${role} de outra organização → 404 antes de abrir`, async () => {
        const res = await ctx.app.inject({
          method: 'GET',
          url: build(a),
          headers: b[role].headers,
        });
        expect(res.statusCode).toBe(404);
      });
    }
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

    for (const role of ['owner', 'storeManager', 'cashier', 'device'] as const) {
      it(`${role} de outra organização → 404, sem dados`, async () => {
        const { url, payload, headers } = build(a);
        const res = await ctx.app.inject({
          method,
          url,
          headers: { ...b[role].headers, ...headers },
          ...(payload ? { payload } : {}),
        });
        expect(res.statusCode).toBe(404);
        expect(res.body).not.toContain(a.orgName);
        expect(res.body).not.toContain(a.storeName);
        expect(res.body).not.toContain(a.catalog.productName);
      });
    }

    // Corre DEPOIS dos intrusos: se mudar dados de A (ex.: arquivar), já não afeta nada.
    it('o dono da própria organização chega lá (o 404 acima não é por acaso)', async () => {
      const { url, payload, headers } = build(a);
      const res = await ctx.app.inject({
        method,
        url,
        headers: { ...a.owner.headers, ...headers },
        ...(payload ? { payload } : {}),
      });
      // Passou a guarda: pode ainda ser recusado por uma regra (409), mas não por acesso.
      expect([401, 403, 404]).not.toContain(res.statusCode);
    });
  });
});
