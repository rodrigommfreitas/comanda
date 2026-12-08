import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { orderBody, seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';

/**
 * Tenant isolation, GENERATED from the registered routes (ADR 0002).
 *
 * Every API route must be in one of two lists. A new route that is in neither fails
 * the suite: whoever writes it has to decide how it is isolated.
 */
type Call = { url: string; payload?: object; headers?: Record<string, string> };

/** Routes with tenant resources: how to call them on the `victim` organization’s data. */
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

  // catalog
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
  // The intruder gets 404 before the body is read as an image (the bytes do not matter).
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
  // The seed version is active: the owner gets 409 (rule), the intruder 404 (access).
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
  // The owner themselves: the positive case gives 422 (last owner), which proves the guard passed.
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
 * SSE connections: only the intruder is tested here (404 before opening). Whoever has access
 * gets a connection that never ends, so the positive case is in realtime.test.ts.
 */
const STREAM_ROUTES: Record<string, (victim: SeededOrg) => string> = {
  'GET /api/stores/:sid/stream': (v) => `/api/stores/${v.storeId}/stream?channels=board`,
  'GET /api/orders/:id/stream': (v) => `/api/orders/${v.order.id}/stream`,
};

/** Routes without tenant data, and why. */
const NOT_TENANT_SCOPED: Record<string, string> = {
  'GET /api/health': 'platform',
  'GET /api/ready': 'platform',
  'POST /api/auth/register': 'creates a person, with no tenant',
  'POST /api/auth/login': "the person's own session",
  'POST /api/auth/logout': "the person's own session",
  'POST /api/auth/password-reset': 'only sends a link to the given email (always 202)',
  'POST /api/auth/password-reset/confirm':
    'only with the emailed token (tested in password-reset.test.ts)',
  'GET /api/auth/me': "only the requester's roles",
  'POST /api/orgs': 'creates a new tenant',
  'GET /api/images/:imageId/:file':
    'public: the published menu images; the id is random and does not reveal the organization',
  'GET /api/menus/:orgSlug/:storeSlug':
    'public: the tenant comes from the address, and only the published menu goes out',
  'POST /api/stores/:sid/orders':
    'public: any customer orders in any store; the tenant comes from the store',
  'POST /api/orders/:id/payments':
    "only with the order's own cookie, never with a role (tested in payments.test.ts)",
  'POST /api/payments/webhooks/:provider':
    'provider (simulated or Stripe): authenticated by the HMAC signature over the raw body',
  'GET /api/fake-provider/intents/:intentId': 'simulated provider page',
  'POST /api/fake-provider/intents/:intentId/decision': 'simulated provider page',
  'POST /api/devices/pairings': 'a screen with no store yet asks for a code',
  'POST /api/devices/pairings/claim':
    "only with the screen's own secret (tested in devices.test.ts)",
  'GET /api/devices/me': 'only the device itself',
  'GET /api/devices/pairings/stream':
    "only with the screen's own secret (tested in realtime.test.ts)",
  'GET /api/stores/:sid/menu': 'public: the same published menu, by store id',
  'GET /api/me/sessions': "only the requester's sessions",
  'GET /api/me/orders':
    "the requester's orders, across all chains: the filter is the session account (tested in accounts.test.ts)",
  'DELETE /api/me': "only the requester's account, with the password",
  'DELETE /api/me/sessions': "only the requester's sessions",
  'DELETE /api/me/sessions/:id':
    "only one of the requester's sessions (someone else's → 404, in team.test.ts)",
  'GET /api/invites/:token': 'only with the invite token (tested in team.test.ts)',
  'POST /api/invites/:token/accept':
    'only with the token AND the invited email account (tested in team.test.ts)',
};

describe('tenant isolation', () => {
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
      .filter((r) => r.method !== 'HEAD') // generated by Fastify for each GET
      .map((r) => `${r.method} ${r.url}`);

  it('classifies every API route', () => {
    const unclassified = apiRoutes().filter(
      (key) => !(key in TENANT_ROUTES) && !(key in NOT_TENANT_SCOPED) && !(key in STREAM_ROUTES),
    );
    expect(unclassified, 'rotas novas sem entrada no teste de isolamento').toEqual([]);
  });

  it('has no routes in the lists that no longer exist', () => {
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
      it(`returns 404 before opening to ${role} of another organization`, async () => {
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
      throw new Error(`Method not supported by the test: ${key}`);
    }

    for (const role of ['owner', 'storeManager', 'cashier', 'device'] as const) {
      it(`returns 404 and no data to ${role} of another organization`, async () => {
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

    // Runs AFTER the intruders: if it changes A's data (e.g. archiving), nothing else is affected.
    it('lets the organization’s own owner through (the 404 above is not by chance)', async () => {
      const { url, payload, headers } = build(a);
      const res = await ctx.app.inject({
        method,
        url,
        headers: { ...a.owner.headers, ...headers },
        ...(payload ? { payload } : {}),
      });
      // It passed the guard: it may still be refused by a rule (409), but not by access.
      expect([401, 403, 404]).not.toContain(res.statusCode);
    });
  });
});
