import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/** Quanto tempo se guarda cada evento para a retoma (plano, §7 e §8). */
export const EVENT_TTL_S = 24 * 60 * 60;

/**
 * Privado ao módulo `realtime`. Os eventos recentes de cada loja, para reenviar a quem
 * religar com `Last-Event-ID`. Só de inserção; o índice TTL apaga-os ao fim de 24 h.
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
// A retoma: "os eventos desta loja depois do n.º X", por ordem. Único: um seq por loja.
eventSchema.index({ storeId: 1, seq: 1 }, { unique: true });
// TTL: o MongoDB apaga sozinho os documentos com mais de 24 h.
eventSchema.index({ createdAt: 1 }, { expireAfterSeconds: EVENT_TTL_S });

/** O último seq de cada loja: `_id` = storeId, e um `$inc` atómico. */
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
