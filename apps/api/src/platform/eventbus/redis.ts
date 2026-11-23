import { Redis } from 'ioredis';
import type { BusEvent, BusHandler, EventBus } from './event-bus.ts';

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
 * Como no Pub/Sub do Redis, a entrega é "no máximo uma vez": um processo desligado perde
 * os eventos desse intervalo. Por isso os eventos são só avisos e os ecrãs voltam a ler
 * o estado por REST ao religar.
 */
export class RedisEventBus implements EventBus {
  private readonly pub: Redis;
  private readonly sub: Redis;
  private readonly handlers = new Map<string, Set<BusHandler>>();

  constructor(url: string) {
    this.pub = new Redis(url, { lazyConnect: false });
    this.sub = new Redis(url, { lazyConnect: false });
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
      void this.sub.subscribe(channel);
    }
    subscribers.add(handler);
    return () => {
      subscribers.delete(handler);
      if (subscribers.size === 0 && this.handlers.get(channel) === subscribers) {
        this.handlers.delete(channel);
        void this.sub.unsubscribe(channel);
      }
    };
  }

  /** Espera até a subscrição de um canal estar ativa no Redis (para os testes). */
  async ready(): Promise<void> {
    await this.sub.ping().catch(() => undefined);
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await Promise.all([this.pub.quit(), this.sub.quit()]);
  }
}
