import pino from 'pino';
import { createModules } from './app.ts';
import { loadConfig } from './config.ts';
import { createOrdersJobs } from './modules/orders/index.ts';
import { createRecordingBus } from './modules/realtime/index.ts';
import { connectMongo, disconnectMongo } from './platform/db/mongo.ts';
import { createEventBus } from './platform/eventbus/index.ts';

/**
 * Processo do worker: trabalho que não deve correr dentro de um pedido HTTP: expirar
 * pedidos por pagar, pôr em vigor as versões do menu agendadas e (uma vez por hora)
 * anonimizar os convidados com mais de 90 dias. Não recebe HTTP.
 *
 * Publica no MESMO EventBus da API (Redis): é assim que um pedido expirado aqui sai da
 * fila da caixa que está aberta numa instância da API.
 */
const config = loadConfig();
const log = pino({
  level: config.LOG_LEVEL,
  ...(config.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
});

if (!config.REDIS_URL) {
  log.warn('sem REDIS_URL: os avisos do worker não chegam aos ecrãs abertos na API');
}
await connectMongo(config.MONGO_URL);
const bus = createEventBus(config.REDIS_URL);
// Como na API: os avisos do worker ficam guardados para a retoma com `Last-Event-ID`.
const orders = createOrdersJobs({
  bus: createRecordingBus(bus, (error) => log.error({ err: error }, 'evento não guardado')),
});
// Os módulos ligados como na API (o catálogo precisa das lojas, da auditoria e do bus).
// Nenhum serve HTTP aqui: só se chamam as tarefas.
const modules = createModules({
  bus,
  config,
  log: (message, data) => log.error(data, message),
});
log.info('worker a correr');

const TICK_MS = 10_000;
/** O RGPD não tem pressa: uma passagem por hora chega (e a primeira logo no arranque). */
const ANONYMIZE_EVERY_MS = 60 * 60 * 1000;
let lastAnonymized = 0;
let running: Promise<void> | null = null;

/** Uma passagem de cada vez: se a anterior ainda corre, esta salta-se. */
function tick(): void {
  if (running) return;
  running = (async () => {
    try {
      const expired = await orders.expireUnpaid();
      if (expired > 0) log.info({ expired }, 'pedidos por pagar expirados');
    } catch (error) {
      log.error({ err: error }, 'falha ao expirar pedidos');
    }
    try {
      const activated = await modules.catalog.service.activateDue();
      if (activated > 0) log.info({ activated }, 'versões do menu em vigor');
    } catch (error) {
      log.error({ err: error }, 'falha ao ativar versões do menu');
    }
    try {
      if (Date.now() - lastAnonymized >= ANONYMIZE_EVERY_MS) {
        const anonymized = await orders.anonymizeOldGuests();
        lastAnonymized = Date.now();
        if (anonymized > 0) log.info({ anonymized }, 'convidados anonimizados (90 dias)');
      }
    } catch (error) {
      log.error({ err: error }, 'falha ao anonimizar convidados');
    } finally {
      running = null;
    }
  })();
}

tick();
const timer = setInterval(tick, TICK_MS);

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  log.info({ signal }, 'a encerrar o worker');
  clearInterval(timer);
  // Deixa acabar a passagem em curso antes de fechar as ligações.
  await running;
  await bus.close();
  await disconnectMongo();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
