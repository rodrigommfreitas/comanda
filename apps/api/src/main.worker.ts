import pino from 'pino';
import { loadConfig } from './config.ts';
import { connectMongo, disconnectMongo } from './platform/db/mongo.ts';

/**
 * Processo do worker: trabalho que não deve correr dentro de um pedido HTTP
 * (expirar pedidos, ativar versões do menu, imagens, resumos). Não recebe HTTP.
 * Ainda sem tarefas: cada módulo vai acrescentar as suas em `jobs.ts`.
 */
const config = loadConfig();
const log = pino({
  level: config.LOG_LEVEL,
  ...(config.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
});

await connectMongo(config.MONGO_URL);
log.info('worker a correr');

const TICK_MS = 10_000;
const timer = setInterval(() => {
  log.debug('tick');
}, TICK_MS);

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  log.info({ signal }, 'a encerrar o worker');
  clearInterval(timer);
  await disconnectMongo();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
