import type { BusEvent, BusHandler, EventBus } from '../../platform/eventbus/index.ts';
import { storeOfChannel, type EventLog } from './event-log.ts';

/**
 * Um EventBus que, antes de publicar, GUARDA o evento (com o próximo número da loja) para
 * a retoma com `Last-Event-ID`. Envolve o bus verdadeiro (memória ou Redis).
 *
 * Guarda-se do lado de quem PUBLICA, uma vez por evento: se fossem os subscritores, com
 * várias instâncias da API cada evento ficava guardado várias vezes. O worker usa o
 * mesmo invólucro, por isso os seus avisos (pedido expirado) também se retomam.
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
      // Sem registo, o aviso segue na mesma (sem id): os ecrãs ligados recebem-no, e quem
      // religar mais tarde lê o estado por REST. Um aviso nunca é a única fonte.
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
