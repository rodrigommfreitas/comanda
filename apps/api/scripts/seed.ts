import { createModules } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { connectMongo, disconnectMongo } from '../src/platform/db/mongo.ts';
import { HttpError } from '../src/platform/errors.ts';

/**
 * Dados de demonstração: uma organização com duas lojas e uma pessoa por papel.
 * Idempotente: pode correr-se várias vezes. As palavras-passe são valores de teste.
 *
 *   pnpm seed
 */
export const DEMO_PASSWORD = 'comanda-demo';
const DEMO_USERS = {
  owner: { email: 'dono@demo.comanda', name: 'Dona da Cadeia' },
  manager: { email: 'gerente@demo.comanda', name: 'Gerente do Centro' },
  cashier: { email: 'caixa@demo.comanda', name: 'Operador de Caixa' },
  kitchen: { email: 'cozinha@demo.comanda', name: 'Cozinha do Centro' },
} as const;

const config = loadConfig();
await connectMongo(config.MONGO_URL);
const { identity, tenancy } = createModules();

async function ensureUser(email: string, name: string): Promise<string> {
  try {
    const { me } = await identity.service.register(
      { email, name, password: DEMO_PASSWORD },
      'seed',
    );
    return me.user.id;
  } catch (error) {
    if (!(error instanceof HttpError && error.statusCode === 409)) throw error;
    const { me } = await identity.service.login(
      { email, password: DEMO_PASSWORD },
      'seed',
      undefined,
    );
    return me.user.id;
  }
}

const ids = {
  owner: await ensureUser(DEMO_USERS.owner.email, DEMO_USERS.owner.name),
  manager: await ensureUser(DEMO_USERS.manager.email, DEMO_USERS.manager.name),
  cashier: await ensureUser(DEMO_USERS.cashier.email, DEMO_USERS.cashier.name),
  kitchen: await ensureUser(DEMO_USERS.kitchen.email, DEMO_USERS.kitchen.name),
};

const existingOrg = (await tenancy.service.memberships(ids.owner)).organizations.find(
  (o) => o.slug === 'demo',
);
const orgId =
  existingOrg?.id ??
  (await tenancy.service.createOrganization(ids.owner, { name: 'Comanda Burgers', slug: 'demo' }))
    .id;
const orgCtx = { organizationId: orgId };

async function ensureStore(slug: string, name: string): Promise<string> {
  const stores = await tenancy.service.listStores(
    { tenant: orgCtx, permissions: new Set(), orgRole: 'org_owner', storeRole: undefined },
    ids.owner,
  );
  const found = stores.find((s) => s.slug === slug);
  return found?.id ?? (await tenancy.service.createStore(orgCtx, { name, slug })).id;
}

const centro = await ensureStore('centro', 'Comanda Burgers Centro');
await ensureStore('aeroporto', 'Comanda Burgers Aeroporto');

const centroCtx = { organizationId: orgId, storeId: centro };
await tenancy.service.setStoreMember(centroCtx, ids.manager, 'store_manager');
await tenancy.service.setStoreMember(centroCtx, ids.cashier, 'cashier');
await tenancy.service.setStoreMember(centroCtx, ids.kitchen, 'kitchen');

console.log('Seed concluído. Contas (palavra-passe "%s"):', DEMO_PASSWORD);
for (const user of Object.values(DEMO_USERS)) console.log(`  ${user.email}  ${user.name}`);
await disconnectMongo();
