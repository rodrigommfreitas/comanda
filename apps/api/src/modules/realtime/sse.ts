import type { FastifyReply, FastifyRequest } from 'fastify';
import type { BusEvent, EventBus } from '../../platform/eventbus/index.ts';
import { PRINCIPALS_CHANNEL, revokedKey } from '../../platform/identity/index.ts';
import type { EventLog } from './event-log.ts';

/** Batimento: um comentário SSE a cada 25 s, para proxies e balanceadores não cortarem a ligação. */
export const HEARTBEAT_MS = 25_000;
/** Quanto tempo o browser espera antes de voltar a ligar, se a ligação cair. */
const RETRY_MS = 3_000;

/** Para retomar: a loja dos canais e o `Last-Event-ID` que o browser enviou ao religar. */
export interface Resume {
  storeId: string;
  lastEventId: string | undefined;
}

/** "42" → 42; qualquer outra coisa (ausente, "abc", "-1") → null: ligação nova. */
function parseLastEventId(value: string | undefined): number | null {
  if (value === undefined || !/^\d{1,15}$/.test(value)) return null;
  return Number(value);
}

/**
 * Server-Sent Events escritos à mão (ADR 0001). Uma ligação HTTP que fica aberta e onde
 * o servidor escreve linhas `data: <json>` separadas por uma linha em branco. O
 * `EventSource` do browser volta a ligar sozinho quando a ligação cai.
 *
 * É o ÚNICO sítio que escreve nas ligações: os módulos só publicam no EventBus.
 */
export class SseHub {
  private readonly open = new Set<() => void>();
  /** As ligações de cada principal, para as fechar quando ele é revogado. */
  private readonly byPrincipal = new Map<string, Set<() => void>>();
  private readonly bus: EventBus;
  private readonly log: EventLog;
  private readonly onError: (error: unknown) => void;

  constructor(bus: EventBus, log: EventLog, onError: (error: unknown) => void = () => {}) {
    this.bus = bus;
    this.log = log;
    this.onError = onError;
    // Revogar um dispositivo noutra instância também chega aqui (pelo EventBus).
    bus.subscribe(PRINCIPALS_CHANNEL, (event) => {
      const key = revokedKey(event);
      if (key) this.closePrincipal(key);
    });
  }

  /** Fecha já todas as ligações abertas deste principal (ex.: dispositivo revogado). */
  closePrincipal(key: string): void {
    for (const close of [...(this.byPrincipal.get(key) ?? [])]) close();
  }

  /** Ligações abertas agora (para testes e métricas). */
  get size(): number {
    return this.open.size;
  }

  /** Abre a ligação e subscreve os canais. A autorização já foi feita por quem chama. */
  stream(
    request: FastifyRequest,
    reply: FastifyReply,
    channels: string[],
    principalKey?: string,
    resume?: Resume,
  ): void {
    // A partir daqui o Fastify deixa de gerir a resposta: escrevemos diretamente no socket.
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // Para proxies que guardam respostas em buffer (nginx); o Caddy usa flush_interval.
      'x-accel-buffering': 'no',
    });
    // A primeira escrita envia os cabeçalhos: o `onopen` do browser dispara aqui.
    res.write(`retry: ${RETRY_MS}\n\n`);

    // O `seq` vai como `id:` (o browser guarda-o e devolve-o em `Last-Event-ID` ao
    // religar); o `data:` leva só o evento do contrato.
    const write = ({ seq, ...event }: BusEvent) => {
      if (res.writableEnded) return;
      res.write(`${seq === undefined ? '' : `id: ${seq}\n`}data: ${JSON.stringify(event)}\n\n`);
    };

    // Retomar: enquanto se lê o que faltou da base de dados, os avisos ao vivo ficam em
    // espera (já subscritos, para nada se perder entre ler e ouvir). Depois enviam-se os
    // que ainda não tinham ido, comparando o seq: nem perdidos, nem repetidos.
    const after = resume ? parseLastEventId(resume.lastEventId) : null;
    let pending: BusEvent[] | null = after === null ? null : [];
    let lastSent = after ?? 0;
    const send = (event: BusEvent) => {
      if (pending) {
        pending.push(event);
        return;
      }
      if (event.seq !== undefined) {
        if (event.seq <= lastSent) return; // já foi na retoma
        lastSent = event.seq;
      }
      write(event);
    };
    const unsubscribe = channels.map((channel) => this.bus.subscribe(channel, send));
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);

    const close = () => {
      if (!this.open.delete(close)) return;
      if (principalKey) this.byPrincipal.get(principalKey)?.delete(close);
      clearInterval(heartbeat);
      for (const off of unsubscribe) off();
      if (!res.writableEnded) res.end();
    };
    this.open.add(close);
    if (principalKey) {
      const mine = this.byPrincipal.get(principalKey) ?? new Set();
      mine.add(close);
      this.byPrincipal.set(principalKey, mine);
    }
    // O cliente fechou o separador, ou a rede caiu.
    request.raw.on('close', close);

    if (resume && after !== null) {
      void this.replay(resume.storeId, channels, after, write).then(
        (replayedUpTo) => {
          lastSent = replayedUpTo;
          const waiting = pending ?? [];
          pending = null;
          for (const event of waiting) send(event);
        },
        (error: unknown) => {
          // Sem retoma possível: o ecrã relê tudo por REST, e os avisos seguem ao vivo.
          this.onError(error);
          write({ type: 'resync', payload: {} });
          lastSent = 0;
          const waiting = pending ?? [];
          pending = null;
          for (const event of waiting) send(event);
        },
      );
    }
  }

  /**
   * Envia os eventos guardados depois de `after`, ou `resync` se o intervalo já não
   * está todo guardado. Devolve a partir de que seq os avisos ao vivo são novos: o último
   * reenviado, ou 0 depois de um `resync` (o id do browser pode até ser "do futuro", e
   * então os avisos seguintes têm números mais baixos e não podem ser descartados).
   */
  private async replay(
    storeId: string,
    channels: string[],
    after: number,
    write: (event: BusEvent) => void,
  ): Promise<number> {
    const found = await this.log.since(storeId, channels, after);
    if (found.gap) {
      write({ type: 'resync', payload: {} });
      return 0;
    }
    let last = after;
    for (const { seq, event } of found.events) {
      write(event);
      last = seq;
    }
    return last;
  }

  /**
   * Encerramento gracioso: fecha todas as ligações. O browser volta a ligar sozinho, e
   * com várias instâncias o balanceador manda-o para outra.
   */
  closeAll(): void {
    for (const close of [...this.open]) close();
  }
}
