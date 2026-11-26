import type { InjectOptions } from 'fastify';
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { App, Modules } from '../../src/app.ts';
import { registerUser, type LoggedIn } from './auth.ts';
import { pairDevice, startPairing, type PairedDevice, type PendingScreen } from './devices.ts';

export interface SeededOrg {
  orgId: string;
  orgName: string;
  orgSlug: string;
  storeId: string;
  storeName: string;
  owner: LoggedIn;
  storeManager: LoggedIn;
  cashier: LoggedIn;
  catalog: SeededCatalog;
  /** Um pedido pago na loja, feito por um cliente convidado. */
  order: SeededOrder;
  /** Um ecrã de estado emparelhado. */
  device: PairedDevice;
  /** Um ecrã à espera de aprovação (para o teste de isolamento aprovar). */
  pendingScreen: PendingScreen;
}

export interface SeededOrder {
  id: string;
  number: string;
  /** O cookie de acesso ao pedido (só o cliente que o fez o tem). */
  guestHeaders: { cookie: string };
}

/** Um pedido válido: o produto do seed, sem extras (o grupo é opcional). */
export function orderBody(catalog: SeededCatalog, overrides: object = {}) {
  return {
    items: [{ productId: catalog.productId, optionIds: [], quantity: 1 }],
    fulfillment: 'take_away',
    customer: { name: 'Cliente', email: 'cliente@exemplo.pt' },
    expectedTotalCents: 750,
    ...overrides,
  };
}

export async function placeOrder(
  app: App,
  storeId: string,
  catalog: SeededCatalog,
): Promise<SeededOrder> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/stores/${storeId}/orders`,
    headers: { 'idempotency-key': randomUUID() },
    payload: orderBody(catalog),
  });
  expect(res.statusCode, res.body).toBe(201);
  const cookie = res.cookies.find((c) => c.name === 'comanda_order');
  return {
    id: res.json().id,
    number: res.json().number,
    guestHeaders: { cookie: `comanda_order=${cookie?.value ?? ''}` },
  };
}

/** Paga um pedido pelo caminho real: intenção → fornecedor simulado → webhook. */
export async function payOrder(app: App, order: SeededOrder): Promise<void> {
  const started = await app.inject({
    method: 'POST',
    url: `/api/orders/${order.id}/payments`,
    headers: order.guestHeaders,
  });
  expect(started.statusCode, started.body).toBe(200);
  const decided = await app.inject({
    method: 'POST',
    url: `/api/fake-provider/intents/${started.json().intentId}/decision`,
    payload: { outcome: 'approve' },
  });
  expect(decided.json().status).toBe('succeeded');
}

export interface SeededCatalog {
  categoryId: string;
  stationTypeId: string;
  priceListId: string;
  productId: string;
  optionId: string;
  productName: string;
  versionId: string;
}

async function ok(app: App, options: InjectOptions, status: number) {
  const res = await app.inject(options);
  expect(res.statusCode, res.body).toBe(status);
  return res.json();
}

/**
 * Um catálogo mínimo e publicado: uma categoria, uma posição, uma tabela de preços
 * atribuída à loja, e um produto feito por pedido com um grupo de opções.
 */
export async function seedCatalog(
  app: App,
  owner: LoggedIn,
  orgId: string,
  storeId: string,
  label: string,
): Promise<SeededCatalog> {
  const headers = owner.headers;
  const base = `/api/orgs/${orgId}`;
  const category = await ok(
    app,
    { method: 'POST', url: `${base}/categories`, headers, payload: { name: 'Hambúrgueres' } },
    201,
  );
  const station = await ok(
    app,
    { method: 'POST', url: `${base}/station-types`, headers, payload: { name: 'Grelhador' } },
    201,
  );
  const priceList = await ok(
    app,
    { method: 'POST', url: `${base}/price-lists`, headers, payload: { name: `Tabela ${label}` } },
    201,
  );
  const productName = `Burger ${label}`;
  const product = await ok(
    app,
    {
      method: 'POST',
      url: `${base}/products`,
      headers,
      payload: {
        categoryId: category.id,
        name: productName,
        allergens: ['gluten', 'milk'],
        productionMode: 'made_to_order',
        stationTypeId: station.id,
        optionGroups: [
          { name: 'Extras', minSelect: 0, maxSelect: 1, options: [{ name: 'Bacon' }] },
        ],
      },
    },
    201,
  );
  const optionId: string = product.optionGroups[0].options[0].id;
  await ok(
    app,
    {
      method: 'PUT',
      url: `${base}/products/${product.id}/prices`,
      headers,
      payload: {
        prices: [{ priceListId: priceList.id, cents: 750 }],
        options: [{ optionId, prices: [{ priceListId: priceList.id, cents: 120 }] }],
      },
    },
    200,
  );
  await ok(
    app,
    {
      method: 'PUT',
      url: `/api/stores/${storeId}/price-list`,
      headers,
      payload: { priceListId: priceList.id },
    },
    200,
  );
  const version = await ok(app, { method: 'POST', url: `${base}/menu-versions`, headers }, 201);
  return {
    categoryId: category.id,
    stationTypeId: station.id,
    priceListId: priceList.id,
    productId: product.id,
    optionId,
    productName,
    versionId: version.id,
  };
}

let counter = 0;

/** Uma organização com uma loja, o dono, um gerente de loja e um operador de caixa. */
export async function seedOrg(app: App, modules: Modules, label: string): Promise<SeededOrg> {
  counter += 1;
  const orgSlug = `${label.toLowerCase()}-${counter}`;
  const orgName = `Cadeia ${label} ${counter}`;
  const owner = await registerUser(app, `Dono ${label}`);

  const org = await app.inject({
    method: 'POST',
    url: '/api/orgs',
    headers: owner.headers,
    payload: { name: orgName, slug: orgSlug },
  });
  expect(org.statusCode, org.body).toBe(201);
  const orgId: string = org.json().id;

  const storeName = `Loja ${label} Centro`;
  const store = await app.inject({
    method: 'POST',
    url: `/api/orgs/${orgId}/stores`,
    headers: owner.headers,
    payload: { name: storeName, slug: 'centro' },
  });
  expect(store.statusCode, store.body).toBe(201);
  const storeId: string = store.json().id;

  // Ainda não há convites: os outros papéis entram pelo serviço, como no seed.
  const ctx = { organizationId: orgId, storeId };
  const storeManager = await registerUser(app, `Gerente ${label}`);
  await modules.tenancy.service.setStoreMember(ctx, storeManager.userId, 'store_manager');
  const cashier = await registerUser(app, `Caixa ${label}`);
  await modules.tenancy.service.setStoreMember(ctx, cashier.userId, 'cashier');

  const catalog = await seedCatalog(app, owner, orgId, storeId, label);
  // Um pedido já pago (com um ticket na posição do seed).
  const order = await placeOrder(app, storeId, catalog);
  if (modules.payments.online === 'fake') {
    await payOrder(app, order);
  } else {
    // Com a Stripe (falsa) no online, a página simulada não paga: paga-se na caixa.
    const paid = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/counter-payments`,
      headers: cashier.headers,
      payload: { method: 'card' },
    });
    expect(paid.statusCode, paid.body).toBe(200);
  }
  const device = await pairDevice(app, owner, storeId, 'board');
  const pendingScreen = await startPairing(app);

  return {
    orgId,
    orgName,
    orgSlug,
    storeId,
    storeName,
    owner,
    storeManager,
    cashier,
    catalog,
    order,
    device,
    pendingScreen,
  };
}

/** Duas organizações independentes, para os testes de isolamento. */
export async function seedTwoOrgs(app: App, modules: Modules) {
  return { a: await seedOrg(app, modules, 'A'), b: await seedOrg(app, modules, 'B') };
}
