import pino from 'pino';
import { createModules } from './app.ts';
import { loadConfig } from './config.ts';
import { createOrdersJobs } from './modules/orders/index.ts';
import { createRecordingBus } from './modules/realtime/index.ts';
import { connectMongo, disconnectMongo } from './platform/db/mongo.ts';
import { createEventBus } from './platform/eventbus/index.ts';

/**
 * The worker process: work that must not run inside an HTTP request: expiring unpaid
 * orders, activating scheduled menu versions and (once an hour) anonymizing guests older
 * than 90 days. It does not serve HTTP.
 *
 * It publishes on the SAME EventBus as the API (Redis): that is how an order expired here
 * leaves the counter queue open on an API instance.
 */
const config = loadConfig();
const log = pino({
  level: config.LOG_LEVEL,
  ...(config.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
});

if (!config.REDIS_URL) {
  log.warn('no REDIS_URL: worker notices will not reach the screens open on the API');
}
await connectMongo(config.MONGO_URL);
const bus = createEventBus(config.REDIS_URL);
// As in the API: worker notices are stored for resuming with `Last-Event-ID`.
const orders = createOrdersJobs({
  bus: createRecordingBus(bus, (error) => log.error({ err: error }, 'event not stored')),
});
// The modules wired as in the API (the catalog needs the stores, the audit log and the bus).
// None of them serves HTTP here: only the jobs are called.
const modules = createModules({
  bus,
  config,
  log: (message, data) => log.error(data, message),
});
log.info('worker a correr');

const TICK_MS = 10_000;
/** GDPR is in no hurry: one pass an hour is enough (and the first one right at startup). */
const ANONYMIZE_EVERY_MS = 60 * 60 * 1000;
let lastAnonymized = 0;
let running: Promise<void> | null = null;

/** One pass at a time: if the previous one is still running, this one is skipped. */
function tick(): void {
  if (running) return;
  running = (async () => {
    try {
      const expired = await orders.expireUnpaid();
      if (expired > 0) log.info({ expired }, 'unpaid orders expired');
    } catch (error) {
      log.error({ err: error }, 'failed to expire orders');
    }
    try {
      const activated = await modules.catalog.service.activateDue();
      if (activated > 0) log.info({ activated }, 'menu versions activated');
    } catch (error) {
      log.error({ err: error }, 'failed to activate menu versions');
    }
    try {
      if (Date.now() - lastAnonymized >= ANONYMIZE_EVERY_MS) {
        const anonymized = await orders.anonymizeOldGuests();
        lastAnonymized = Date.now();
        if (anonymized > 0) log.info({ anonymized }, 'convidados anonimizados (90 dias)');
      }
    } catch (error) {
      log.error({ err: error }, 'failed to anonymize guests');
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
  // Lets the pass in progress finish before closing the connections.
  await running;
  await bus.close();
  await disconnectMongo();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
