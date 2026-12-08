import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/** How long each event is kept for resuming (plan, §7 and §8). */
export const EVENT_TTL_S = 24 * 60 * 60;

/**
 * Private to the `realtime` module. Each store's recent events, to resend to whoever
 * reconnects with `Last-Event-ID`. Insert-only; the TTL index deletes them after 24 h.
 */
const eventSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    storeId: { type: String, required: true },
    seq: { type: Number, required: true },
    channel: { type: String, required: true },
    type: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: Date, required: true },
  },
  { versionKey: false },
);
// Resuming: "this store's events after no. X", in order. Unique: one seq per store.
eventSchema.index({ storeId: 1, seq: 1 }, { unique: true });
// TTL: MongoDB deletes documents older than 24 h on its own.
eventSchema.index({ createdAt: 1 }, { expireAfterSeconds: EVENT_TTL_S });

/** Each store's last seq: `_id` = storeId, with an atomic `$inc`. */
const sequenceSchema = new Schema(
  { _id: { type: String, required: true }, seq: { type: Number, required: true, default: 0 } },
  { versionKey: false },
);

export const StreamEventModel = mongoose.model('StreamEvent', eventSchema, 'events');
export const StreamSequenceModel = mongoose.model(
  'StreamSequence',
  sequenceSchema,
  'eventSequences',
);
