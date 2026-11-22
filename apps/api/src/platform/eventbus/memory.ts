import type { BusEvent, BusHandler, EventBus } from './event-bus.ts';

/**
 * Bus em memória: só serve com UMA instância da API, porque um evento publicado
 * noutro processo (outra instância, ou o worker) nunca chega aqui.
 */
export class MemoryEventBus implements EventBus {
  private readonly handlers = new Map<string, Set<BusHandler>>();

  async publish(channel: string, event: BusEvent): Promise<void> {
    const subscribers = this.handlers.get(channel);
    if (!subscribers) return;
    for (const handler of [...subscribers]) {
      // Entrega assíncrona, como no Redis: quem publica nunca espera nem falha por um subscritor.
      queueMicrotask(() => handler(event));
    }
  }

  subscribe(channel: string, handler: BusHandler): () => void {
    let subscribers = this.handlers.get(channel);
    if (!subscribers) {
      subscribers = new Set();
      this.handlers.set(channel, subscribers);
    }
    subscribers.add(handler);
    return () => {
      subscribers.delete(handler);
      if (subscribers.size === 0) this.handlers.delete(channel);
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
  }
}
