import { randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import { buildApp, type AppDeps } from '../../src/app.ts';
import { loadConfig } from '../../src/config.ts';
import { connectMongo, disconnectMongo, pingMongo } from '../../src/platform/db/mongo.ts';
import { MemoryEventBus } from '../../src/platform/eventbus/index.ts';

/**
 * Uma app por ficheiro de teste, com a sua própria base de dados dentro do replica set
 * partilhado, para os ficheiros poderem correr em paralelo sem se pisarem.
 */
export async function buildTestApp(overrides: Partial<AppDeps> = {}) {
  const uri = new URL(inject('mongoUri'));
  uri.pathname = `/comanda-test-${randomUUID()}`;
  const config = loadConfig({ NODE_ENV: 'test', MONGO_URL: uri.toString() });
  await connectMongo(config.MONGO_URL);

  const app = await buildApp({
    config,
    bus: new MemoryEventBus(),
    probes: { mongo: pingMongo },
    ...overrides,
  });

  return {
    app,
    async close() {
      await app.close();
      await disconnectMongo();
    },
  };
}
