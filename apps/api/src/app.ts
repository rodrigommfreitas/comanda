import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { Redis } from 'ioredis';
import { allowedOrigins, type AppConfig } from './config.ts';
import { createAuditModule } from './modules/audit/index.ts';
import { createAvailabilityModule } from './modules/availability/index.ts';
import { createCatalogModule } from './modules/catalog/index.ts';
import { createDevicesModule } from './modules/devices/index.ts';
import { createIdentityModule, SESSION_COOKIE } from './modules/identity/index.ts';
import { createOrdersModule } from './modules/orders/index.ts';
import { createPaymentsModule, stripeApi, type StripeApi } from './modules/payments/index.ts';
import { createRealtimeModule, createRecordingBus } from './modules/realtime/index.ts';
import { createReportingModule } from './modules/reporting/index.ts';
import { createTenancyModule } from './modules/tenancy/index.ts';
import { HttpError, registerErrorHandling } from './platform/errors.ts';
import type { EventBus } from './platform/eventbus/index.ts';
import { healthRoutes, type HealthProbes } from './platform/health/routes.ts';
import { createGuards, registerIdentity, registerOriginCheck } from './platform/identity/index.ts';
import { loggerOptions } from './platform/logger.ts';
import { MemoryHitCounter, RedisHitCounter } from './platform/rate-limit.ts';
import { createMailer, type Mailer } from './platform/mail/index.ts';
import { createObjectStorage, type ObjectStorage } from './platform/storage/index.ts';

/** Os módulos de domínio, ligados uns aos outros só pelas suas APIs públicas. */
export function createModules(deps: {
  bus: EventBus;
  config: AppConfig;
  /** Onde ficam as fotos. Por omissão, o que a config diz (S3 ou memória). */
  storage?: ObjectStorage;
  /** Por onde saem os emails. Por omissão, o que a config diz (SMTP ou memória). */
  mailer?: Mailer;
  /** A API da Stripe. Por omissão, a verdadeira se houver chave; os testes passam uma falsa. */
  stripe?: StripeApi;
  log?: (message: string, data: object) => void;
}) {
  const storage = deps.storage ?? createObjectStorage(deps.config);
  const mailer = deps.mailer ?? createMailer(deps.config);
  const log = deps.log ?? ((message: string, data: object) => console.warn(message, data));
  // Todos os módulos publicam por aqui: cada evento de uma loja fica guardado (com o seu
  // número) antes de seguir para o bus verdadeiro, para a retoma com `Last-Event-ID`.
  const bus = createRecordingBus(deps.bus, (error) => log('evento não guardado', { error }));
  // O `tenancy` precisa das pessoas (`identity`) e da auditoria, que são criados depois
  // dele: recebe funções, chamadas só quando chega um pedido.
  const tenancy = createTenancyModule({
    users: (ids) => identity.service.userCards(ids),
    audit: (ctx, who, entry) => audit.service.record(ctx, who, entry),
    bus,
  });
  const identity = createIdentityModule({
    memberships: tenancy.service,
    bus,
    mailer,
    publicUrl: deps.config.PUBLIC_URL,
    log,
    // Criados mais abaixo: funções, chamadas só quando alguém apaga a conta.
    accountData: {
      leaveAll: (userId) => tenancy.service.leaveAll(userId),
      forgetCustomer: (userId) => orders.service.forgetCustomer(userId),
    },
  });
  // A auditoria vem primeiro: os módulos com ações sensíveis recebem `audit.service.record`.
  const audit = createAuditModule({ userNames: (ids) => identity.service.userNames(ids) });
  // `availability` e `catalog` precisam um do outro (o menu mostra o que está esgotado;
  // só se esgota o que está no menu): ligam-se por funções, chamadas só mais tarde.
  const availability = createAvailabilityModule({
    bus,
    menuProducts: async (storeId) => {
      const menu = await catalog.service.pricedMenu(storeId);
      return menu ? new Map([...menu.products.values()].map((p) => [p.id, p.name])) : null;
    },
    managersCanDisableProducts: async (ctx) =>
      (await tenancy.service.getOrganization(ctx)).managersCanDisableProducts,
    audit: (ctx, who, entry) => audit.service.record(ctx, who, entry),
  });
  const catalog = createCatalogModule({
    stores: tenancy.service,
    bus,
    storage,
    availability: (ctx) => availability.service.snapshot(ctx),
    audit: audit.service.record,
  });
  const devices = createDevicesModule({
    bus,
    stationIds: async (ctx) => (await catalog.service.listStationTypes(ctx)).map((s) => s.id),
    audit: audit.service.record,
  });
  const orders = createOrdersModule({
    pricedMenu: (storeId) => catalog.service.pricedMenu(storeId),
    access: tenancy.service.access,
    bus,
    storeCard: async (storeId) => {
      const found = await tenancy.service.findPublicStoreById(storeId);
      return found
        ? {
            store: { name: found.store.name, slug: found.store.slug },
            organization: { name: found.organization.name, slug: found.organization.slug },
          }
        : null;
    },
  });
  const payments = createPaymentsModule({
    orders: orders.service,
    fakePaymentSecret: deps.config.FAKE_PAYMENT_SECRET,
    stripe: stripeConfig(deps.config, deps.stripe),
    audit: audit.service.record,
    log,
  });
  const reporting = createReportingModule({
    sales: orders.sales,
    storesOf: (ctx) => tenancy.service.storesOf(ctx),
    currencyOf: async (ctx) => (await tenancy.service.getOrganization(ctx)).currency,
  });
  const realtime = createRealtimeModule({
    bus,
    access: tenancy.service.access,
    orders: orders.service,
    devices: devices.service,
    storeExists: async (storeId) => (await tenancy.service.findPublicStoreById(storeId)) !== null,
    onError: (error) => log('retoma do SSE falhou', { error }),
  });
  return {
    /** O bus com registo (para os testes publicarem como os módulos). */
    bus,
    storage,
    mailer,
    tenancy,
    identity,
    audit,
    catalog,
    availability,
    devices,
    orders,
    payments,
    reporting,
    realtime,
  };
}
export type Modules = ReturnType<typeof createModules>;

/** A Stripe só entra com o segredo do webhook (a config garante que vem com a chave). */
function stripeConfig(config: AppConfig, api: StripeApi | undefined) {
  const webhookSecret = config.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) return null;
  const key = config.STRIPE_SECRET_KEY;
  const client = api ?? (key ? stripeApi(key) : null);
  return client ? { api: client, webhookSecret, publicUrl: config.PUBLIC_URL } : null;
}

/** Tudo o que a app recebe de fora. Os testes passam as suas versões. */
export interface AppDeps {
  config: AppConfig;
  bus: EventBus;
  probes: HealthProbes;
  storage?: ObjectStorage;
  /**
   * Os contadores do rate limit, partilhados por todas as instâncias. Sem ele ficam na
   * memória de cada uma: com duas instâncias, cada cliente teria o dobro do limite.
   */
  rateLimitRedis?: Redis;
  /** Os testes criam-nos para poderem semear dados pelo serviço (ex.: membros). */
  modules?: Modules;
}

export interface RouteEntry {
  method: string;
  url: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Todas as rotas registadas: o teste de isolamento é gerado a partir daqui. */
    routeTable: RouteEntry[];
  }
}

/**
 * Monta a app sem a pôr a escutar: `main.api.ts` faz o `listen`, os testes usam `inject`.
 */
export async function buildApp(deps: AppDeps) {
  const { config } = deps;
  const modules =
    deps.modules ??
    createModules({ bus: deps.bus, config, ...(deps.storage ? { storage: deps.storage } : {}) });

  // O type provider TEM de ser encadeado aqui. Chamado mais tarde sobre uma variável,
  // compila e não faz nada (lab 04).
  const app = Fastify({
    logger: loggerOptions(config),
    genReqId: () => randomUUID(),
    // O IP real do cliente vem do Caddy (X-Forwarded-For), só se o pedido vier dele.
    trustProxy: config.TRUST_PROXY,
    ajv: {
      customOptions: {
        // Por omissão, o Fastify APAGA em silêncio as propriedades a mais. Queremos um 400:
        // corpos fechados (`additionalProperties: false`) recusam mass assignment.
        removeAdditional: false,
      },
    },
  }).withTypeProvider<TypeBoxTypeProvider>();

  const routeTable: RouteEntry[] = [];
  app.decorate('routeTable', routeTable);
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) routeTable.push({ method, url: route.url });
  });

  registerErrorHandling(app);

  // Qual das instâncias respondeu (também nas ligações SSE, que copiam os cabeçalhos).
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('x-comanda-instance', config.INSTANCE_ID);
  });

  await app.register(cookie);
  await app.register(rateLimit, {
    global: false, // só nas rotas que o pedem (login, emparelhar, criar pedidos)
    ...(deps.rateLimitRedis
      ? {
          redis: deps.rateLimitRedis,
          nameSpace: 'comanda-rl:',
          // Se o Redis falhar, deixa passar (e não recusa tudo): o limite protege, mas não
          // pode ser ele a derrubar o serviço.
          skipOnError: true,
        }
      : {}),
    errorResponseBuilder: () =>
      new HttpError(429, 'Too Many Requests', 'Demasiadas tentativas. Tenta daqui a um minuto.'),
  });
  registerOriginCheck(app, allowedOrigins(config));
  // As portas, por ordem: a sessão de uma pessoa, depois a credencial de um ecrã.
  registerIdentity(app, [modules.identity.sessionDoor, modules.devices.deviceDoor]);
  const guards = createGuards(modules.tenancy.service.access);

  // O swagger regista-se ANTES das rotas, senão não as vê.
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Comanda API',
        version: '0.1.0',
        description: 'Pedidos e cozinha em tempo real para cadeias de serviço rápido.',
      },
      servers: [{ url: '/' }],
      components: {
        securitySchemes: {
          sessionCookie: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE },
        },
      },
    },
    // Uma rota com corpo em bruto (a foto) declara `consumes` mas não `body`: o validador
    // recusaria um Buffer. O corpo binário entra só na documentação.
    transform: ({ schema, url }) =>
      schema?.consumes && !schema.body
        ? { schema: { ...schema, body: { type: 'string', format: 'binary' } }, url }
        : { schema, url },
  });
  // Em `/api/docs` para ficar atrás do mesmo prefixo que o Caddy encaminha para a API.
  await app.register(swaggerUi, { routePrefix: '/api/docs' });

  await app.register(healthRoutes(deps.probes), { prefix: '/api' });
  await app.register(
    modules.identity.routes({
      service: modules.identity.service,
      passwordReset: modules.identity.passwordReset,
      deleteAccount: modules.identity.deleteAccount,
      guards,
      secureCookies: config.NODE_ENV === 'production',
      loginRateLimitMax: config.LOGIN_RATE_LIMIT_MAX,
      passwordResetRateLimitMax: config.PASSWORD_RESET_RATE_LIMIT_MAX,
    }),
    { prefix: '/api' },
  );
  await app.register(modules.tenancy.routes(modules.tenancy.service, guards), { prefix: '/api' });
  await app.register(
    modules.tenancy.teamRoutes({
      team: modules.tenancy.team,
      guards,
      afterAccept: (request, reply, userId) =>
        modules.identity.renewSession(request, reply, userId, secureCookies),
    }),
    { prefix: '/api' },
  );
  await app.register(modules.catalog.routes(modules.catalog.service, guards), { prefix: '/api' });
  const secureCookies = config.NODE_ENV === 'production';
  await app.register(
    modules.orders.routes({
      service: modules.orders.service,
      guards,
      secureCookies,
      cancel: (orderId, principal, who, reason) =>
        modules.payments.service.cancel(orderId, principal, who, reason),
      orderRateLimit: {
        perClient: config.ORDER_RATE_LIMIT_MAX,
        perOrganization: config.ORG_ORDER_RATE_LIMIT_MAX,
        organizationOf: async (storeId) =>
          (await modules.tenancy.service.findPublicStoreById(storeId))?.organization.id,
        counter: deps.rateLimitRedis
          ? new RedisHitCounter(deps.rateLimitRedis)
          : new MemoryHitCounter(),
      },
    }),
    {
      prefix: '/api',
    },
  );
  await app.register(modules.payments.routes(modules.payments.service, guards), { prefix: '/api' });
  await app.register(modules.audit.routes(modules.audit.service, guards), { prefix: '/api' });
  await app.register(modules.reporting.routes(modules.reporting.service, guards), {
    prefix: '/api',
  });
  await app.register(modules.availability.routes(modules.availability.service, guards), {
    prefix: '/api',
  });
  await app.register(
    modules.devices.routes({
      service: modules.devices.service,
      guards,
      secureCookies,
      rateLimitMax: config.PAIRING_RATE_LIMIT_MAX,
    }),
    { prefix: '/api' },
  );
  await app.register(modules.realtime.routes(), { prefix: '/api' });
  // Ao encerrar, fechar as ligações SSE: sem isto, o app.close() esperava por elas para sempre.
  app.addHook('preClose', async () => modules.realtime.hub.closeAll());

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
