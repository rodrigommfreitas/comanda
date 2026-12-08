import { Redis } from 'ioredis';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { connectMongo, disconnectMongo, ensureIndexes, pingMongo } from './platform/db/mongo.ts';
import { createEventBus } from './platform/eventbus/index.ts';
import { createObjectStorage } from './platform/storage/index.ts';

/** The API process: HTTP and SSE, stateless, in several instances (ADR 0003). */
const config = loadConfig();
await connectMongo(config.MONGO_URL);

const bus = createEventBus(config.REDIS_URL);
// The image bucket must exist before the first upload.
const storage = createObjectStorage(config);
await storage.ensureReady();
// A dedicated connection for the rate-limit counters (shared between instances).
// Short timeouts: if Redis fails, the limit lets requests through instead of hanging them.
const rateLimitRedis = config.REDIS_URL
  ? new Redis(config.REDIS_URL, { connectTimeout: 500, maxRetriesPerRequest: 1 })
  : undefined;
rateLimitRedis?.on('error', (error) => console.warn('[rate limit]', error.message));
const app = await buildApp({
  config,
  bus,
  storage,
  probes: { mongo: pingMongo },
  ...(rateLimitRedis ? { rateLimitRedis } : {}),
});
await ensureIndexes();

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'a encerrar');
  // Stops accepting connections and waits for the requests in progress.
  await app.close();
  await bus.close();
  await rateLimitRedis?.quit();
  await disconnectMongo();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });
