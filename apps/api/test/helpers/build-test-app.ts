import { randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import { buildApp, createModules, type AppDeps } from '../../src/app.ts';
import { loadConfig } from '../../src/config.ts';
import type { StripeApi } from '../../src/modules/payments/index.ts';
import {
  connectMongo,
  disconnectMongo,
  ensureIndexes,
  pingMongo,
} from '../../src/platform/db/mongo.ts';
import { MemoryEventBus } from '../../src/platform/eventbus/index.ts';

/**
 * Uma app por ficheiro de teste, com a sua própria base de dados dentro do replica set
 * partilhado, para os ficheiros poderem correr em paralelo sem se pisarem.
 */
export async function buildTestApp(
  overrides: Partial<Omit<AppDeps, 'config'>> & {
    env?: Record<string, string>;
    /** Uma API da Stripe falsa (com `STRIPE_WEBHOOK_SECRET` no `env`). */
    stripe?: StripeApi;
  } = {},
) {
  const uri = new URL(inject('mongoUri'));
  uri.pathname = `/comanda-test-${randomUUID()}`;
  const config = loadConfig({
    NODE_ENV: 'test',
    MONGO_URL: uri.toString(),
    // Os testes fazem muitos logins seguidos; o teste do limite baixa-o explicitamente.
    LOGIN_RATE_LIMIT_MAX: '10000',
    PAIRING_RATE_LIMIT_MAX: '10000',
    ORDER_RATE_LIMIT_MAX: '10000',
    ORG_ORDER_RATE_LIMIT_MAX: '10000',
    PASSWORD_RESET_RATE_LIMIT_MAX: '10000',
    ...overrides.env,
  });
  await connectMongo(config.MONGO_URL);

  const bus = overrides.bus ?? new MemoryEventBus();
  const modules =
    overrides.modules ??
    createModules({
      bus,
      config,
      log: () => {},
      ...(overrides.stripe ? { stripe: overrides.stripe } : {}),
    });
  const app = await buildApp({
    config,
    bus,
    probes: overrides.probes ?? { mongo: pingMongo },
    modules,
    ...(overrides.rateLimitRedis ? { rateLimitRedis: overrides.rateLimitRedis } : {}),
  });
  await ensureIndexes();

  return {
    app,
    modules,
    bus,
    config,
    async close() {
      await app.close();
      await disconnectMongo();
    },
  };
}

export type TestContext = Awaited<ReturnType<typeof buildTestApp>>;
