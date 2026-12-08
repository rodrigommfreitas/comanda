/**
 * A domain event on its way to the screens (ADR 0001). The shape of each `type` is a
 * TypeBox schema in `packages/contract`; here the bus only carries it.
 */
export interface BusEvent {
  readonly type: string;
  readonly payload: unknown;
  /**
   * The event's number within its store, set by the `RecordingEventBus` (`realtime` module)
   * when it stores it. Sent as `id:` over SSE, so the browser can resume with
   * `Last-Event-ID`. Not in `data:`: it is not part of the contract event.
   */
  readonly seq?: number;
}

export type BusHandler = (event: BusEvent) => void;

/**
 * The only path to real time: modules publish here, and only the `realtime` module
 * subscribes and writes to the SSE connections. Implementations: in memory (one instance)
 * and Redis Pub/Sub (several instances and the worker).
 */
export interface EventBus {
  publish(channel: string, event: BusEvent): Promise<void>;
  /** Returns the function that cancels the subscription. */
  subscribe(channel: string, handler: BusHandler): () => void;
  close(): Promise<void>;
}
