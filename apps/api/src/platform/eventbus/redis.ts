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
 * Bus over Redis Pub/Sub: an event published by ANY process (an API instance, or the
 * worker) reaches every instance that has the channel subscribed.
 *
 * Two connections are needed: a connection in subscriber mode only accepts subscription
 * commands, so publishing goes through the other one. Each Redis channel is subscribed
 * once per process, when the first listener appears, and dropped with the last one.
 *
 * Subscriptions are only sent with the connection `ready`, and ALL of them are repeated on
 * every `ready` (startup and each reconnect). Why: ioredis lets a SUBSCRIBE through while
 * still in `connect`; the connection enters subscriber mode, the check ioredis runs next
 * (INFO) fails, it reconnects, and since it never reached `ready` it does not keep the
 * subscriptions to restore them. The `principals` channel was silently lost, and revoking
 * a screen stopped closing its connections (caught by the e2e suite).
 *
 * As with Redis Pub/Sub, delivery is "at most once": a disconnected process loses the
 * events of that interval. That is why events are only notices and the screens read the
 * state again over REST on reconnect.
 */
export class RedisEventBus implements EventBus {
  private readonly pub: Redis;
  private readonly sub: Redis;
  private readonly handlers = new Map<string, Set<BusHandler>>();

  constructor(url: string, onError: (error: unknown) => void = defaultOnError) {
    this.pub = new Redis(url, { lazyConnect: false });
    // A single mechanism to restore subscriptions: ours, on `ready` (see above).
    this.sub = new Redis(url, { lazyConnect: false, autoResubscribe: false });
    // Without an `error` listener, ioredis prints "Unhandled error event". It reconnects on its own.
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
      // Before `ready`, it only goes into the map: the `ready` listener subscribes it.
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

  /** Waits until the connection is ready and the subscriptions are active in Redis (for tests). */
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
