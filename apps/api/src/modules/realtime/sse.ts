import type { FastifyReply, FastifyRequest } from 'fastify';
import type { BusEvent, EventBus } from '../../platform/eventbus/index.ts';
import { PRINCIPALS_CHANNEL, revocationOf } from '../../platform/identity/index.ts';
import type { EventLog } from './event-log.ts';

/** Batimento: um comentário SSE a cada 25 s, para proxies e balanceadores não cortarem a ligação. */
export const HEARTBEAT_MS = 25_000;
/** Quanto tempo o browser espera antes de voltar a ligar, se a ligação cair. */
const RETRY_MS = 3_000;

/**
 * De quem é a ligação: as chaves por que se pode fechar (a pessoa, a sessão, o ecrã) e a
 * loja dos canais, para uma revogação limitada a certas lojas.
 */
export interface Owner {
  keys: readonly string[];
  storeId: string | undefined;
}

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
  /** As ligações de cada chave (pessoa, sessão, ecrã), para as fechar ao revogar. */
  private readonly byKey = new Map<string, Map<() => void, string | undefined>>();
  private readonly bus: EventBus;
  private readonly log: EventLog;
  private readonly onError: (error: unknown) => void;

  constructor(bus: EventBus, log: EventLog, onError: (error: unknown) => void = () => {}) {
    this.bus = bus;
    this.log = log;
    this.onError = onError;
    // Revogar um dispositivo noutra instância também chega aqui (pelo EventBus).
    bus.subscribe(PRINCIPALS_CHANNEL, (event) => {
      const revocation = revocationOf(event);
      if (revocation) this.closePrincipal(revocation.key, revocation.storeIds);
    });
  }

  /**
   * Fecha já as ligações abertas desta chave (ex.: dispositivo revogado). Com `storeIds`,
   * só as dessas lojas. O browser volta a ligar sozinho, e a abertura volta a autorizar:
   * quem ainda tem acesso (ex.: é dono da organização) volta a entrar.
   */
  closePrincipal(key: string, storeIds?: readonly string[]): void {
    for (const [close, storeId] of [...(this.byKey.get(key) ?? [])]) {
      if (storeIds === undefined || (storeId !== undefined && storeIds.includes(storeId))) {
        close();
      }
    }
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
    owner?: Owner,
    resume?: Resume,
  ): void {
    // A partir daqui o Fastify deixa de gerir a resposta: escrevemos diretamente no socket.
    reply.hijack();
    const res = reply.raw;
    // Os cabeçalhos já postos pelos hooks (ex.: `X-Comanda-Instance`), que o hijack
    // deixaria para trás.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) res.setHeader(name, value);
    }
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
    // que ainda não tinham ido: nem perdidos, nem repetidos.
    //
    // Compara-se com o CONJUNTO dos números reenviados, e não com o maior: dois avisos
    // publicados ao mesmo tempo recebem os números X-1 e X por ordem, mas podem ficar
    // gravados pela ordem inversa. A leitura pode ver o X e ainda não o X-1, que chega
    // depois ao vivo e NÃO pode ser descartado por ser "menor do que o último".
    const after = resume ? parseLastEventId(resume.lastEventId) : null;
    let pending: BusEvent[] | null = after === null ? null : [];
    let replayed: ReadonlySet<number> = new Set();
    const send = (event: BusEvent) => {
      if (pending) {
        pending.push(event);
        return;
      }
      if (event.seq !== undefined && replayed.has(event.seq)) return; // já foi na retoma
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
    // O cliente fechou o separador, ou a rede caiu.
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
          // Sem retoma possível: o ecrã relê tudo por REST, e os avisos seguem ao vivo.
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
   * Envia os eventos guardados depois de `after`, ou `resync` se o intervalo já não
   * está todo guardado. Devolve os números reenviados (vazio depois de um `resync`).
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
   * Encerramento gracioso: fecha todas as ligações. O browser volta a ligar sozinho, e
   * com várias instâncias o balanceador manda-o para outra.
   */
  closeAll(): void {
    for (const close of [...this.open]) close();
  }
}
