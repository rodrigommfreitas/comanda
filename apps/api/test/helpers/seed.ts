import { expect } from 'vitest';
import type { App, Modules } from '../../src/app.ts';
import { registerUser, type LoggedIn } from './auth.ts';

export interface SeededOrg {
  orgId: string;
  orgName: string;
  orgSlug: string;
  storeId: string;
  storeName: string;
  owner: LoggedIn;
  storeManager: LoggedIn;
  cashier: LoggedIn;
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

  return { orgId, orgName, orgSlug, storeId, storeName, owner, storeManager, cashier };
}

/** Duas organizações independentes, para os testes de isolamento. */
export async function seedTwoOrgs(app: App, modules: Modules) {
  return { a: await seedOrg(app, modules, 'A'), b: await seedOrg(app, modules, 'B') };
}
