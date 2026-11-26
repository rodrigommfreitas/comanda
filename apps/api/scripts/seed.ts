import type { Allergen, ProductionMode } from '@comanda/contract';
import { createModules } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { systemAuditContext } from '../src/platform/audit.ts';
import { connectMongo, disconnectMongo } from '../src/platform/db/mongo.ts';
import { HttpError } from '../src/platform/errors.ts';
import { MemoryEventBus } from '../src/platform/eventbus/index.ts';

/** O seed não é um pedido HTTP: na auditoria, as suas ações aparecem como do sistema. */
const seedAudit = systemAuditContext('seed', `seed-${new Date().toISOString()}`);

/**
 * Dados de demonstração: uma organização com duas lojas e uma pessoa por papel.
 * Idempotente: pode correr-se várias vezes. As palavras-passe são valores de teste.
 *
 *   pnpm seed
 */
export const DEMO_PASSWORD = 'comanda-demo';
const DEMO_USERS = {
  owner: { email: 'dono@demo.comanda', name: 'Dona da Cadeia' },
  menu: { email: 'menu@demo.comanda', name: 'Gestora de Menu' },
  analyst: { email: 'analista@demo.comanda', name: 'Analista da Cadeia' },
  manager: { email: 'gerente@demo.comanda', name: 'Gerente do Centro' },
  cashier: { email: 'caixa@demo.comanda', name: 'Operador de Caixa' },
  kitchen: { email: 'cozinha@demo.comanda', name: 'Cozinha do Centro' },
} as const;

const config = loadConfig();
await connectMongo(config.MONGO_URL);
const { identity, tenancy, catalog } = createModules({ bus: new MemoryEventBus(), config });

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
  menu: await ensureUser(DEMO_USERS.menu.email, DEMO_USERS.menu.name),
  analyst: await ensureUser(DEMO_USERS.analyst.email, DEMO_USERS.analyst.name),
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
await tenancy.service.setOrganizationMember(orgCtx, ids.menu, 'menu_manager');
await tenancy.service.setOrganizationMember(orgCtx, ids.analyst, 'analyst');

async function ensureStore(slug: string, name: string): Promise<string> {
  const stores = await tenancy.service.listStores(
    {
      tenant: orgCtx,
      permissions: new Set(),
      orgRole: 'org_owner',
      storeRole: undefined,
      stationTypeIds: undefined,
    },
    ids.owner,
  );
  const found = stores.find((s) => s.slug === slug);
  return found?.id ?? (await tenancy.service.createStore(orgCtx, { name, slug })).id;
}

const centro = await ensureStore('centro', 'Comanda Burgers Centro');
const aeroporto = await ensureStore('aeroporto', 'Comanda Burgers Aeroporto');

const centroCtx = { organizationId: orgId, storeId: centro };
await tenancy.service.setStoreMember(centroCtx, ids.manager, 'store_manager');
await tenancy.service.setStoreMember(centroCtx, ids.cashier, 'cashier');
await tenancy.service.setStoreMember(centroCtx, ids.kitchen, 'kitchen');

// ------------------------------------------------------------------ menu de demonstração

type Opt = { name: string; cents: number };
type Group = { name: string; min: number; max: number; options: Opt[] };
type DemoProduct = {
  category: string;
  name: string;
  description?: string;
  cents: number;
  allergens: Allergen[];
  mode: ProductionMode;
  /** Por pedido: a posição do ticket. Stock pronto: a que o repõe (vista de volume). */
  station?: 'Grelhador' | 'Sobremesas' | 'Fritadeira';
  groups?: Group[];
};

const EXTRAS: Group = {
  name: 'Extras',
  min: 0,
  max: 3,
  options: [
    { name: 'Bacon', cents: 120 },
    { name: 'Queijo extra', cents: 80 },
    { name: 'Ovo estrelado', cents: 100 },
  ],
};
const WITHOUT: Group = {
  name: 'Retirar',
  min: 0,
  max: 3,
  options: [
    { name: 'Sem cebola', cents: 0 },
    { name: 'Sem pickles', cents: 0 },
    { name: 'Sem molho', cents: 0 },
  ],
};
const DRINK_SIZE: Group = {
  name: 'Tamanho',
  min: 1,
  max: 1,
  options: [
    { name: 'Pequeno', cents: 0 },
    { name: 'Médio', cents: 40 },
    { name: 'Grande', cents: 80 },
  ],
};

const DEMO_MENU: DemoProduct[] = [
  {
    category: 'Hambúrgueres',
    name: 'Clássico',
    description: 'Carne de novilho, alface, tomate e molho da casa.',
    cents: 650,
    allergens: ['gluten', 'eggs', 'mustard'],
    mode: 'made_to_order',
    station: 'Grelhador',
    groups: [EXTRAS, WITHOUT],
  },
  {
    category: 'Hambúrgueres',
    name: 'Duplo Bacon',
    description: 'Duas carnes, bacon estaladiço e cheddar.',
    cents: 890,
    allergens: ['gluten', 'milk', 'eggs', 'mustard'],
    mode: 'made_to_order',
    station: 'Grelhador',
    groups: [EXTRAS, WITHOUT],
  },
  {
    category: 'Hambúrgueres',
    name: 'Vegetariano',
    description: 'Hambúrguer de grão e beterraba, rúcula e maionese de ervas.',
    cents: 720,
    allergens: ['gluten', 'soybeans', 'sesame'],
    mode: 'made_to_order',
    station: 'Grelhador',
    groups: [WITHOUT],
  },
  {
    category: 'Menus',
    name: 'Menu Clássico',
    description: 'Clássico, acompanhamento e bebida.',
    cents: 990,
    allergens: ['gluten', 'eggs', 'mustard'],
    mode: 'made_to_order',
    station: 'Grelhador',
    groups: [
      {
        name: 'Acompanhamento',
        min: 1,
        max: 1,
        options: [
          { name: 'Batata frita média', cents: 0 },
          { name: 'Salada da casa', cents: 50 },
        ],
      },
      {
        name: 'Bebida',
        min: 1,
        max: 1,
        options: [
          { name: 'Cola', cents: 0 },
          { name: 'Laranja', cents: 0 },
          { name: 'Água 50 cl', cents: 0 },
        ],
      },
    ],
  },
  {
    category: 'Acompanhamentos',
    name: 'Batata frita',
    cents: 220,
    allergens: [],
    mode: 'ready_stock',
    station: 'Fritadeira',
    groups: [
      {
        name: 'Tamanho',
        min: 1,
        max: 1,
        options: [
          { name: 'Pequena', cents: 0 },
          { name: 'Média', cents: 50 },
          { name: 'Grande', cents: 100 },
        ],
      },
    ],
  },
  {
    category: 'Acompanhamentos',
    name: 'Nuggets (6)',
    cents: 450,
    allergens: ['gluten', 'celery'],
    mode: 'ready_stock',
    station: 'Fritadeira',
  },
  {
    category: 'Bebidas',
    name: 'Refrigerante',
    cents: 180,
    allergens: [],
    mode: 'ready_stock',
    groups: [
      DRINK_SIZE,
      {
        name: 'Sabor',
        min: 1,
        max: 1,
        options: [
          { name: 'Cola', cents: 0 },
          { name: 'Laranja', cents: 0 },
          { name: 'Limão', cents: 0 },
        ],
      },
    ],
  },
  { category: 'Bebidas', name: 'Água 50 cl', cents: 120, allergens: [], mode: 'no_kitchen' },
  {
    category: 'Sobremesas',
    name: 'Gelado de baunilha',
    cents: 250,
    allergens: ['milk'],
    mode: 'made_to_order',
    station: 'Sobremesas',
    groups: [
      {
        name: 'Cobertura',
        min: 0,
        max: 1,
        options: [
          { name: 'Caramelo', cents: 40 },
          { name: 'Chocolate', cents: 40 },
        ],
      },
    ],
  },
];

/** O aeroporto é 20% mais caro, arredondado aos 10 cêntimos. */
const airport = (cents: number) => Math.round((cents * 1.2) / 10) * 10;

if ((await catalog.service.listProducts(orgCtx)).length === 0) {
  const categories = new Map<string, string>();
  for (const name of ['Hambúrgueres', 'Menus', 'Acompanhamentos', 'Bebidas', 'Sobremesas']) {
    categories.set(name, (await catalog.service.createCategory(orgCtx, { name })).id);
  }
  const stations = new Map<string, string>();
  for (const name of ['Grelhador', 'Sobremesas', 'Fritadeira']) {
    stations.set(name, (await catalog.service.createStationType(orgCtx, name)).id);
  }
  const centroList = await catalog.service.createPriceList(orgCtx, 'Centro');
  const aeroportoList = await catalog.service.createPriceList(orgCtx, 'Aeroporto');
  const pricesFor = (cents: number) => [
    { priceListId: centroList.id, cents },
    { priceListId: aeroportoList.id, cents: airport(cents) },
  ];

  for (const [i, item] of DEMO_MENU.entries()) {
    const product = await catalog.service.createProduct(orgCtx, {
      categoryId: categories.get(item.category) ?? '',
      name: item.name,
      ...(item.description ? { description: item.description } : {}),
      sortOrder: i * 10,
      allergens: item.allergens,
      productionMode: item.mode,
      ...(item.station ? { stationTypeId: stations.get(item.station) ?? '' } : {}),
      optionGroups: (item.groups ?? []).map((g) => ({
        name: g.name,
        minSelect: g.min,
        maxSelect: g.max,
        options: g.options.map((o) => ({ name: o.name })),
      })),
    });
    // As opções voltam pela mesma ordem: casam-se com os preços da definição.
    const demoOptions = (item.groups ?? []).flatMap((g) => g.options);
    const createdOptions = product.optionGroups.flatMap((g) => g.options);
    await catalog.service.setProductPrices(
      orgCtx,
      product.id,
      {
        prices: pricesFor(item.cents),
        options: createdOptions.map((o, j) => ({
          optionId: o.id,
          prices: pricesFor(demoOptions[j]?.cents ?? 0),
        })),
      },
      seedAudit,
    );
  }

  await catalog.service.assignPriceList(
    { organizationId: orgId, storeId: centro },
    centroList.id,
    seedAudit,
  );
  await catalog.service.assignPriceList(
    { organizationId: orgId, storeId: aeroporto },
    aeroportoList.id,
    seedAudit,
  );
  await catalog.service.publish(orgCtx, ids.owner, seedAudit);
  console.log('Menu de demonstração criado e publicado.');
}

// Atualização de uma base de dados de demonstração ANTERIOR à vista de volume: a posição
// "Fritadeira" e os produtos de stock pronto que ela repõe. Idempotente: só corre se a
// posição ainda não existir; publica uma versão nova do menu para os pedidos a levarem.
if (!(await catalog.service.listStationTypes(orgCtx)).some((s) => s.name === 'Fritadeira')) {
  const fryer = await catalog.service.createStationType(orgCtx, 'Fritadeira');
  const stocked = new Set(DEMO_MENU.filter((p) => p.station === 'Fritadeira').map((p) => p.name));
  for (const product of await catalog.service.listProducts(orgCtx)) {
    if (!stocked.has(product.name) || product.productionMode !== 'ready_stock') continue;
    await catalog.service.replaceProduct(orgCtx, product.id, {
      categoryId: product.categoryId,
      name: product.name,
      ...(product.description ? { description: product.description } : {}),
      sortOrder: product.sortOrder,
      allergens: product.allergens,
      productionMode: product.productionMode,
      stationTypeId: fryer.id,
      // Com os ids: as opções (e os seus preços) mantêm-se.
      optionGroups: product.optionGroups.map((g) => ({
        id: g.id,
        name: g.name,
        minSelect: g.minSelect,
        maxSelect: g.maxSelect,
        options: g.options.map((o) => ({ id: o.id, name: o.name })),
      })),
    });
  }
  await catalog.service.publish(orgCtx, ids.owner, seedAudit);
  console.log('Posição "Fritadeira" criada (vista de volume) e menu publicado.');
}

console.log('Seed concluído. Contas (palavra-passe "%s"):', DEMO_PASSWORD);
for (const user of Object.values(DEMO_USERS)) console.log(`  ${user.email}  ${user.name}`);
await disconnectMongo();
