import type { FastifyReply, FastifyRequest } from 'fastify';
import type { BusEvent, EventBus } from '../../platform/eventbus/index.ts';
import { PRINCIPALS_CHANNEL, revocationOf } from '../../platform/identity/index.ts';
import type { EventLog } from './event-log.ts';

/** Heartbeat: an SSE comment every 25 s, so proxies and load balancers do not cut the connection. */
export const HEARTBEAT_MS = 25_000;
/** How long the browser waits before reconnecting if the connection drops. */
const RETRY_MS = 3_000;

/**
 * Who owns the connection: the keys it can be closed by (the person, the session, the
 * screen) and the channels' store, for a revocation limited to certain stores.
 */
export interface Owner {
  keys: readonly string[];
  storeId: string | undefined;
}

/** For resuming: the channels' store and the `Last-Event-ID` the browser sent on reconnect. */
export interface Resume {
  storeId: string;
  lastEventId: string | undefined;
}

/** "42" → 42; anything else (missing, "abc", "-1") → null: a new connection. */
function parseLastEventId(value: string | undefined): number | null {
  if (value === undefined || !/^\d{1,15}$/.test(value)) return null;
  return Number(value);
}

/**
 * Hand-written Server-Sent Events (ADR 0001). An HTTP connection that stays open and where
 * the server writes `data: <json>` lines separated by a blank line. The browser's
 * `EventSource` reconnects on its own when the connection drops.
 *
 * It is the ONLY place that writes to the connections: modules only publish on the EventBus.
 */
export class SseHub {
  private readonly open = new Set<() => void>();
  /** The connections of each key (person, session, screen), to close them when revoking. */
  private readonly byKey = new Map<string, Map<() => void, string | undefined>>();
  private readonly bus: EventBus;
  private readonly log: EventLog;
  private readonly onError: (error: unknown) => void;

  constructor(bus: EventBus, log: EventLog, onError: (error: unknown) => void = () => {}) {
    this.bus = bus;
    this.log = log;
    this.onError = onError;
    // Revoking a device on another instance also arrives here (through the EventBus).
    bus.subscribe(PRINCIPALS_CHANNEL, (event) => {
      const revocation = revocationOf(event);
      if (revocation) this.closePrincipal(revocation.key, revocation.storeIds);
    });
  }

  /**
   * Closes this key's open connections now (e.g. a revoked device). With `storeIds`,
   * only those in these stores. The browser reconnects on its own, and opening authorizes
   * again: whoever still has access (e.g. the organization owner) gets back in.
   */
  closePrincipal(key: string, storeIds?: readonly string[]): void {
    for (const [close, storeId] of [...(this.byKey.get(key) ?? [])]) {
      if (storeIds === undefined || (storeId !== undefined && storeIds.includes(storeId))) {
        close();
      }
    }
  }

  /** Connections open now (for tests and metrics). */
  get size(): number {
    return this.open.size;
  }

  /** Opens the connection and subscribes to the channels. The caller has already authorized it. */
  stream(
    request: FastifyRequest,
    reply: FastifyReply,
    channels: string[],
    owner?: Owner,
    resume?: Resume,
  ): void {
    // From here on Fastify stops managing the response: we write directly to the socket.
    reply.hijack();
    const res = reply.raw;
    // The headers already set by the hooks (e.g. `X-Comanda-Instance`), which the hijack
    // would leave behind.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) res.setHeader(name, value);
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // For proxies that buffer responses (nginx); Caddy uses flush_interval.
      'x-accel-buffering': 'no',
    });
    // The first write sends the headers: the browser's `onopen` fires here.
    res.write(`retry: ${RETRY_MS}\n\n`);

    // The `seq` goes as `id:` (the browser keeps it and sends it back in `Last-Event-ID` on
    // reconnect); `data:` carries only the contract event.
    const write = ({ seq, ...event }: BusEvent) => {
      if (res.writableEnded) return;
      res.write(`${seq === undefined ? '' : `id: ${seq}\n`}data: ${JSON.stringify(event)}\n\n`);
    };

    // Resuming: while what was missed is read from the database, live notices wait
    // (already subscribed, so nothing is lost between reading and listening). Then the
    // ones not yet sent go out: neither lost nor repeated.
    //
    // Compared against the SET of resent numbers, not the largest: two notices published
    // at the same time get numbers X-1 and X in order, but may be stored in reverse
    // order. The read may see X and not yet X-1, which arrives live afterwards and must
    // NOT be discarded for being "lower than the last one".
    const after = resume ? parseLastEventId(resume.lastEventId) : null;
    let pending: BusEvent[] | null = after === null ? null : [];
    let replayed: ReadonlySet<number> = new Set();
    const send = (event: BusEvent) => {
      if (pending) {
        pending.push(event);
        return;
      }
      if (event.seq !== undefined && replayed.has(event.seq)) return; // already sent in the resume
      write(event);
    };
    const unsubscribe = channels.map((channel) => this.bus.subscribe(channel, send));
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);

    const close = () => {
      if (!this.open.delete(close)) return;
      for (const key of owner?.keys ?? []) this.byKey.get(key)?.delete(close);
      clearInterval(heartbeat);
      for (const off of unsubscribe) off();
      if (!res.writableEnded) res.end();
    };
    this.open.add(close);
    for (const key of owner?.keys ?? []) {
      const mine = this.byKey.get(key) ?? new Map<() => void, string | undefined>();
      mine.set(close, owner?.storeId);
      this.byKey.set(key, mine);
    }
    // The client closed the tab, or the network dropped.
    request.raw.on('close', close);

    if (resume && after !== null) {
      void this.replay(resume.storeId, channels, after, write).then(
        (sent) => {
          replayed = sent;
          const waiting = pending ?? [];
          pending = null;
          for (const event of waiting) send(event);
        },
        (error: unknown) => {
          // No resume possible: the screen rereads everything over REST, and notices continue live.
          this.onError(error);
          write({ type: 'resync', payload: {} });
          const waiting = pending ?? [];
          pending = null;
          for (const event of waiting) send(event);
        },
      );
    }
  }

  /**
   * Sends the events stored after `after`, or `resync` if the range is no longer fully
   * stored. Returns the resent numbers (empty after a `resync`).
   */
  private async replay(
    storeId: string,
    channels: string[],
    after: number,
    write: (event: BusEvent) => void,
  ): Promise<ReadonlySet<number>> {
    const found = await this.log.since(storeId, channels, after);
    if (found.gap) {
      write({ type: 'resync', payload: {} });
      return new Set();
    }
    for (const { event } of found.events) write(event);
    return new Set(found.events.map((e) => e.seq));
  }

  /**
   * Graceful shutdown: closes every connection. The browser reconnects on its own, and with
   * several instances the load balancer sends it to another one.
   */
  closeAll(): void {
    for (const close of [...this.open]) close();
  }
}
