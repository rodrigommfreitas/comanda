import type { BusEvent, BusHandler, EventBus } from '../../platform/eventbus/index.ts';
import { storeOfChannel, type EventLog } from './event-log.ts';

/**
 * An EventBus that, before publishing, STORES the event (with the store's next number) for
 * resuming with `Last-Event-ID`. It wraps the real bus (memory or Redis).
 *
 * Storing happens on the PUBLISHER side, once per event: if subscribers did it, with
 * several API instances each event would be stored several times. The worker uses the
 * same wrapper, so its notices (expired order) can be resumed too.
 */
export class RecordingEventBus implements EventBus {
  private readonly inner: EventBus;
  private readonly log: EventLog;
  private readonly onError: (error: unknown) => void;
  private readonly now: () => Date;

  constructor(
    inner: EventBus,
    log: EventLog,
    onError: (error: unknown) => void,
    now: () => Date = () => new Date(),
  ) {
    this.inner = inner;
    this.log = log;
    this.onError = onError;
    this.now = now;
  }

  async publish(channel: string, event: BusEvent): Promise<void> {
    const storeId = storeOfChannel(channel);
    if (!storeId) return this.inner.publish(channel, event);
    let seq: number | undefined;
    try {
      seq = await this.log.append(storeId, channel, event, this.now());
    } catch (error) {
      // Without a record, the notice still goes out (without an id): connected screens get
      // it, and whoever reconnects later reads the state over REST. A notice is never the only source.
      this.onError(error);
    }
    return this.inner.publish(channel, seq === undefined ? event : { ...event, seq });
  }

  subscribe(channel: string, handler: BusHandler): () => void {
    return this.inner.subscribe(channel, handler);
  }

  close(): Promise<void> {
    return this.inner.close();
  }
}
