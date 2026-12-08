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

/** The domain modules, wired to each other only through their public APIs. */
export function createModules(deps: {
  bus: EventBus;
  config: AppConfig;
  /** Where images are stored. By default, whatever the config says (S3 or memory). */
  storage?: ObjectStorage;
  /** How emails go out. By default, whatever the config says (SMTP or memory). */
  mailer?: Mailer;
  /** The Stripe API. By default, the real one if there is a key; tests pass a fake. */
  stripe?: StripeApi;
  log?: (message: string, data: object) => void;
}) {
  const storage = deps.storage ?? createObjectStorage(deps.config);
  const mailer = deps.mailer ?? createMailer(deps.config);
  const log = deps.log ?? ((message: string, data: object) => console.warn(message, data));
  // Every module publishes through here: each store event is stored (with its number)
  // before going on to the real bus, for resuming with `Last-Event-ID`.
  const bus = createRecordingBus(deps.bus, (error) => log('evento não guardado', { error }));
  // `tenancy` needs people (`identity`) and the audit log, which are created after it:
  // it receives functions, called only when a request arrives.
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
    // Created further down: functions, called only when someone deletes their account.
    accountData: {
      leaveAll: (userId) => tenancy.service.leaveAll(userId),
      forgetCustomer: (userId) => orders.service.forgetCustomer(userId),
    },
  });
  // The audit log comes first: modules with sensitive actions receive `audit.service.record`.
  const audit = createAuditModule({ userNames: (ids) => identity.service.userNames(ids) });
  // `availability` and `catalog` need each other (the menu shows what is sold out; only
  // what is on the menu can sell out): they are wired by functions, called only later.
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
    /** The recording bus (so tests publish the way the modules do). */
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

/** Stripe is only enabled with the webhook secret (the config ensures it comes with the key). */
function stripeConfig(config: AppConfig, api: StripeApi | undefined) {
  const webhookSecret = config.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) return null;
  const key = config.STRIPE_SECRET_KEY;
  const client = api ?? (key ? stripeApi(key) : null);
  return client ? { api: client, webhookSecret, publicUrl: config.PUBLIC_URL } : null;
}

/** Everything the app receives from outside. Tests pass their own versions. */
export interface AppDeps {
  config: AppConfig;
  bus: EventBus;
  probes: HealthProbes;
  storage?: ObjectStorage;
  /**
   * The rate-limit counters, shared by every instance. Without it they live in each
   * instance's memory: with two instances, each client would get twice the limit.
   */
  rateLimitRedis?: Redis;
  /** Tests create them so they can seed data through the service (e.g. members). */
  modules?: Modules;
}

export interface RouteEntry {
  method: string;
  url: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Every registered route: the isolation test is generated from here. */
    routeTable: RouteEntry[];
  }
}

/**
 * Builds the app without listening: `main.api.ts` calls `listen`, tests use `inject`.
 */
export async function buildApp(deps: AppDeps) {
  const { config } = deps;
  const modules =
    deps.modules ??
    createModules({ bus: deps.bus, config, ...(deps.storage ? { storage: deps.storage } : {}) });

  // The type provider MUST be chained here. Called later on a variable, it compiles
  // and does nothing (lab 04).
  const app = Fastify({
    logger: loggerOptions(config),
    genReqId: () => randomUUID(),
    // The client's real IP comes from Caddy (X-Forwarded-For), only if the request came through it.
    trustProxy: config.TRUST_PROXY,
    ajv: {
      customOptions: {
        // By default, Fastify silently DELETES extra properties. We want a 400:
        // closed bodies (`additionalProperties: false`) reject mass assignment.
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

  // Which instance answered (also on SSE connections, which copy the headers).
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('x-comanda-instance', config.INSTANCE_ID);
  });

  await app.register(cookie);
  await app.register(rateLimit, {
    global: false, // only on the routes that ask for it (login, pairing, creating orders)
    ...(deps.rateLimitRedis
      ? {
          redis: deps.rateLimitRedis,
          nameSpace: 'comanda-rl:',
          // If Redis fails, let requests through (rather than refusing all): the limit
          // protects the service, but must not be what takes it down.
          skipOnError: true,
        }
      : {}),
    errorResponseBuilder: () =>
      new HttpError(429, 'Too Many Requests', 'Demasiadas tentativas. Tenta daqui a um minuto.'),
  });
  registerOriginCheck(app, allowedOrigins(config));
  // The ports, in order: a person's session, then a screen's credential.
  registerIdentity(app, [modules.identity.sessionDoor, modules.devices.deviceDoor]);
  const guards = createGuards(modules.tenancy.service.access);

  // Swagger is registered BEFORE the routes, otherwise it does not see them.
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Comanda API',
        version: '0.1.0',
        description: 'Real-time ordering and kitchen platform for quick-service chains.',
      },
      servers: [{ url: '/' }],
      components: {
        securitySchemes: {
          sessionCookie: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE },
        },
      },
    },
    // A route with a raw body (the image) declares `consumes` but not `body`: the validator
    // would reject a Buffer. The binary body only goes into the documentation.
    transform: ({ schema, url }) =>
      schema?.consumes && !schema.body
        ? { schema: { ...schema, body: { type: 'string', format: 'binary' } }, url }
        : { schema, url },
  });
  // At `/api/docs` to sit behind the same prefix Caddy forwards to the API.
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
  // On shutdown, close the SSE connections: without this, app.close() waited for them forever.
  app.addHook('preClose', async () => modules.realtime.hub.closeAll());

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
