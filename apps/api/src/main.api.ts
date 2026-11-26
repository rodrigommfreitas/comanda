import { Redis } from 'ioredis';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { connectMongo, disconnectMongo, ensureIndexes, pingMongo } from './platform/db/mongo.ts';
import { createEventBus } from './platform/eventbus/index.ts';
import { createObjectStorage } from './platform/storage/index.ts';

/** Processo da API: HTTP e SSE, sem estado, em várias instâncias (ADR 0003). */
const config = loadConfig();
await connectMongo(config.MONGO_URL);

const bus = createEventBus(config.REDIS_URL);
// O bucket das fotos tem de existir antes do primeiro envio.
const storage = createObjectStorage(config);
await storage.ensureReady();
// Uma ligação própria para os contadores do rate limit (partilhados entre instâncias).
// Tempos curtos: se o Redis falhar, o limite deixa passar em vez de pendurar os pedidos.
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
  // Deixa de aceitar ligações e espera pelos pedidos em curso.
  await app.close();
  await bus.close();
  await rateLimitRedis?.quit();
  await disconnectMongo();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });
