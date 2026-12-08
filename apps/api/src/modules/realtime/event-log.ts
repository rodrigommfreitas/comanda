import type { BusEvent } from '../../platform/eventbus/index.ts';
import { StreamEventModel, StreamSequenceModel } from './model.ts';

/** A stored event, with its number within the store. */
export interface LoggedEvent {
  seq: number;
  channel: string;
  event: BusEvent;
}

/** The channels that belong to a store (the second segment is the store). */
const STORE_CHANNELS = new Set(['position', 'assembly', 'board', 'pos', 'menu', 'order']);

/**
 * A channel's store, or null if the channel is not stored (`pairing:<id>`, `principals`):
 * pairing recovers on its own (`tryClaim` on open) and revocation is internal.
 */
export function storeOfChannel(channel: string): string | null {
  const [kind, storeId] = channel.split(':');
  return kind && storeId && STORE_CHANNELS.has(kind) ? storeId : null;
}

/** The maximum number of events resent. Beyond this, reloading is cheaper. */
export const MAX_REPLAY = 500;

/**
 * The log of each store's recent events (`events` collection). The `realtime` module's
 * repository: only it reads and writes it.
 */
export class EventLog {
  /** Takes the store's next number and stores the event with it. */
  async append(storeId: string, channel: string, event: BusEvent, at: Date): Promise<number> {
    const counter = await StreamSequenceModel.findOneAndUpdate(
      { _id: storeId },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    ).lean<{ seq: number }>();
    if (!counter) throw new Error('Event counter not returned');
    await StreamEventModel.create({
      storeId,
      seq: counter.seq,
      channel,
      type: event.type,
      payload: event.payload,
      createdAt: at,
    });
    return counter.seq;
  }

  /**
   * What it takes to resume after event `after`: the events of these channels that came
   * next, or `gap` if the range is no longer fully stored.
   */
  async since(
    storeId: string,
    channels: string[],
    after: number,
  ): Promise<{ gap: true } | { gap: false; events: LoggedEvent[] }> {
    const [counter, oldest] = await Promise.all([
      StreamSequenceModel.findById(storeId).lean<{ seq: number }>(),
      StreamEventModel.findOne({ storeId }, { seq: 1 }).sort({ seq: 1 }).lean<{ seq: number }>(),
    ]);
    const latest = counter?.seq ?? 0;
    // An id "from the future": the browser comes from another database (or the counter restarted).
    if (after > latest) return { gap: true };
    if (after === latest) return { gap: false, events: [] };
    // The events after `after` were already deleted by the TTL (or never stored).
    if (!oldest || oldest.seq > after + 1) return { gap: true };

    const docs = await StreamEventModel.find(
      { storeId, seq: { $gt: after }, channel: { $in: channels } },
      { seq: 1, channel: 1, type: 1, payload: 1 },
    )
      .sort({ seq: 1 })
      .limit(MAX_REPLAY + 1)
      .lean<{ seq: number; channel: string; type: string; payload: unknown }[]>();
    if (docs.length > MAX_REPLAY) return { gap: true };
    return {
      gap: false,
      events: docs.map((d) => ({
        seq: d.seq,
        channel: d.channel,
        event: { type: d.type, payload: d.payload, seq: d.seq },
      })),
    };
  }
}
