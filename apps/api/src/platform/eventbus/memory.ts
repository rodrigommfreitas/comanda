import type { BusEvent, BusHandler, EventBus } from './event-bus.ts';

/**
 * In-memory bus: only works with ONE API instance, because an event published in another
 * process (another instance, or the worker) never arrives here.
 */
export class MemoryEventBus implements EventBus {
  private readonly handlers = new Map<string, Set<BusHandler>>();

  async publish(channel: string, event: BusEvent): Promise<void> {
    const subscribers = this.handlers.get(channel);
    if (!subscribers) return;
    for (const handler of [...subscribers]) {
      // Asynchronous delivery, as with Redis: the publisher never waits on or fails because of a subscriber.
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
