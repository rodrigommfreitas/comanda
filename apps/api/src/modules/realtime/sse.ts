import type { FastifyReply, FastifyRequest } from 'fastify';
import type { BusEvent, EventBus } from '../../platform/eventbus/index.ts';
import { PRINCIPALS_CHANNEL, revokedKey } from '../../platform/identity/index.ts';

/** Batimento: um comentário SSE a cada 25 s, para proxies e balanceadores não cortarem a ligação. */
export const HEARTBEAT_MS = 25_000;
/** Quanto tempo o browser espera antes de voltar a ligar, se a ligação cair. */
const RETRY_MS = 3_000;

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

  constructor(bus: EventBus) {
    this.bus = bus;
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

    const send = (event: BusEvent) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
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
  }

  /**
   * Encerramento gracioso: fecha todas as ligações. O browser volta a ligar sozinho, e
   * com várias instâncias o balanceador manda-o para outra.
   */
  closeAll(): void {
    for (const close of [...this.open]) close();
  }
}
