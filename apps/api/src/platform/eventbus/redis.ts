import { Redis } from 'ioredis';
import type { BusEvent, BusHandler, EventBus } from './event-bus.ts';

function defaultOnError(error: unknown): void {
  console.warn('[RedisEventBus]', error instanceof Error ? error.message : error);
}

function isBusEvent(value: unknown): value is BusEvent {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    'payload' in value
  );
}

/**
 * Bus sobre Redis Pub/Sub: um evento publicado por QUALQUER processo (uma instância da
 * API, ou o worker) chega a todas as instâncias que tenham o canal subscrito.
 *
 * São precisas duas ligações: uma ligação em modo de subscrição só aceita comandos de
 * subscrição, por isso publica-se pela outra. Cada canal do Redis é subscrito uma vez
 * por processo, quando aparece o primeiro interessado, e larga-se com o último.
 *
 * As subscrições só se enviam com a ligação `ready`, e TODAS se repetem a cada `ready`
 * (arranque e cada religação). Porquê: o ioredis deixa passar um SUBSCRIBE ainda durante
 * o `connect`; a ligação entra em modo de subscrição, a verificação que o ioredis faz a
 * seguir (INFO) falha, ele religa, e como nunca chegou a `ready` não guarda as
 * subscrições para as repor. O canal `principals` ficava perdido em silêncio, e revogar
 * um ecrã deixava de fechar as ligações (apanhado pelo e2e).
 *
 * Como no Pub/Sub do Redis, a entrega é "no máximo uma vez": um processo desligado perde
 * os eventos desse intervalo. Por isso os eventos são só avisos e os ecrãs voltam a ler
 * o estado por REST ao religar.
 */
export class RedisEventBus implements EventBus {
  private readonly pub: Redis;
  private readonly sub: Redis;
  private readonly handlers = new Map<string, Set<BusHandler>>();

  constructor(url: string, onError: (error: unknown) => void = defaultOnError) {
    this.pub = new Redis(url, { lazyConnect: false });
    // Um só mecanismo de repor as subscrições: o nosso, no `ready` (ver acima).
    this.sub = new Redis(url, { lazyConnect: false, autoResubscribe: false });
    // Sem um ouvinte de `error`, o ioredis escreve "Unhandled error event". Ele religa sozinho.
    this.pub.on('error', onError);
    this.sub.on('error', onError);
    this.sub.on('ready', () => {
      const channels = [...this.handlers.keys()];
      if (channels.length > 0) void this.sub.subscribe(...channels).catch(onError);
    });
    this.sub.on('message', (channel: string, message: string) => {
      const subscribers = this.handlers.get(channel);
      if (!subscribers) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(message);
      } catch {
        return;
      }
      if (!isBusEvent(parsed)) return;
      const event = parsed;
      for (const handler of [...subscribers]) handler(event);
    });
  }

  async publish(channel: string, event: BusEvent): Promise<void> {
    await this.pub.publish(channel, JSON.stringify(event));
  }

  subscribe(channel: string, handler: BusHandler): () => void {
    let subscribers = this.handlers.get(channel);
    if (!subscribers) {
      subscribers = new Set();
      this.handlers.set(channel, subscribers);
      // Antes do `ready`, fica só no mapa: o ouvinte do `ready` subscreve-o.
      if (this.sub.status === 'ready') void this.sub.subscribe(channel).catch(() => undefined);
    }
    subscribers.add(handler);
    return () => {
      subscribers.delete(handler);
      if (subscribers.size === 0 && this.handlers.get(channel) === subscribers) {
        this.handlers.delete(channel);
        if (this.sub.status === 'ready') {
          void this.sub.unsubscribe(channel).catch(() => undefined);
        }
      }
    };
  }

  /** Espera até a ligação estar pronta e as subscrições ativas no Redis (para os testes). */
  async ready(): Promise<void> {
    if (this.sub.status !== 'ready') {
      await new Promise<void>((resolve) => this.sub.once('ready', () => resolve()));
    }
    await this.sub.ping().catch(() => undefined);
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await Promise.all([this.pub.quit(), this.sub.quit()]);
  }
}
