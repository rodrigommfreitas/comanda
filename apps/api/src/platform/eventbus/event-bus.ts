/**
 * Um evento de domínio a caminho dos ecrãs (ADR 0001). A forma de cada `type` será um
 * esquema TypeBox em `packages/contract`; aqui o bus só transporta.
 */
export interface BusEvent {
  readonly type: string;
  readonly payload: unknown;
  /**
   * O número do evento na sua loja, posto pelo `RecordingEventBus` (módulo `realtime`)
   * quando o guarda. Vai como `id:` no SSE, para o browser poder retomar com
   * `Last-Event-ID`. Não vai no `data:`: não faz parte do evento do contrato.
   */
  readonly seq?: number;
}

export type BusHandler = (event: BusEvent) => void;

/**
 * O único caminho para o tempo real: os módulos publicam aqui, e só o módulo `realtime`
 * subscreve e escreve nas ligações SSE. Implementações: em memória (uma instância) e,
 * mais tarde, Redis Pub/Sub (várias instâncias e o worker).
 */
export interface EventBus {
  publish(channel: string, event: BusEvent): Promise<void>;
  /** Devolve a função que cancela a subscrição. */
  subscribe(channel: string, handler: BusHandler): () => void;
  close(): Promise<void>;
}
