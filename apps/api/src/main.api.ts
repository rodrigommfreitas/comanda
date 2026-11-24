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
const app = await buildApp({ config, bus, storage, probes: { mongo: pingMongo } });
await ensureIndexes();

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'a encerrar');
  // Deixa de aceitar ligações e espera pelos pedidos em curso.
  await app.close();
  await bus.close();
  await disconnectMongo();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });
