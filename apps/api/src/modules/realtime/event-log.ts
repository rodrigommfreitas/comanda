import type { BusEvent } from '../../platform/eventbus/index.ts';
import { StreamEventModel, StreamSequenceModel } from './model.ts';

/** Um evento guardado, já com o seu número na loja. */
export interface LoggedEvent {
  seq: number;
  channel: string;
  event: BusEvent;
}

/** Os canais que pertencem a uma loja (o segundo segmento é a loja). */
const STORE_CHANNELS = new Set(['position', 'assembly', 'board', 'pos', 'menu', 'order']);

/**
 * A loja de um canal, ou null se o canal não se guarda (`pairing:<id>`, `principals`):
 * o emparelhamento recupera sozinho (`tryClaim` ao abrir) e a revogação é interna.
 */
export function storeOfChannel(channel: string): string | null {
  const [kind, storeId] = channel.split(':');
  return kind && storeId && STORE_CHANNELS.has(kind) ? storeId : null;
}

/** Quantos eventos se reenviam, no máximo. Mais do que isto: é mais barato recarregar. */
export const MAX_REPLAY = 500;

/**
 * O registo dos eventos recentes de cada loja (coleção `events`). Repositório do módulo
 * `realtime`: só ele o lê e escreve.
 */
export class EventLog {
  /** Dá o próximo número da loja e guarda o evento com ele. */
  async append(storeId: string, channel: string, event: BusEvent, at: Date): Promise<number> {
    const counter = await StreamSequenceModel.findOneAndUpdate(
      { _id: storeId },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    ).lean<{ seq: number }>();
    if (!counter) throw new Error('Contador de eventos não devolvido');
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
   * O que é preciso para retomar depois do evento `after`: os eventos destes canais que
   * vieram a seguir, ou `gap` se o intervalo já não está todo guardado.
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
    // Um id do "futuro": o browser vem de outra base de dados (ou o contador recomeçou).
    if (after > latest) return { gap: true };
    if (after === latest) return { gap: false, events: [] };
    // Os eventos a seguir a `after` já foram apagados pelo TTL (ou nunca ficaram).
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
