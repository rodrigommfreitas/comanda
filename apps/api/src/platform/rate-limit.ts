import type { Redis } from 'ioredis';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { HttpError } from './errors.ts';

/**
 * Um contador por chave e por janela fixa (ex.: "pedidos desta organização neste minuto").
 *
 * Porque não o `@fastify/rate-limit`: o plugin aplica UM limite por pedido (marca o pedido
 * depois do primeiro), e criar um pedido tem dois: por cliente (o plugin) e por
 * organização (este). A janela fixa é mais simples do que a deslizante; o custo é que,
 * na fronteira entre dois minutos, podem passar até 2× o limite. Para um travão contra
 * abusos, chega.
 */
export interface HitCounter {
  /** Conta mais um e devolve o total nesta janela e os ms que faltam para ela acabar. */
  hit(key: string, windowMs: number): Promise<{ count: number; resetMs: number }>;
}

export class MemoryHitCounter implements HitCounter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  async hit(key: string, windowMs: number) {
    const now = this.now();
    const current = this.windows.get(key);
    const window =
      current && current.resetAt > now ? current : { count: 0, resetAt: now + windowMs };
    window.count += 1;
    this.windows.set(key, window);
    return { count: window.count, resetMs: window.resetAt - now };
  }
}

/** No Redis: todas as instâncias da API contam juntas. */
export class RedisHitCounter implements HitCounter {
  private readonly redis: Redis;
  private readonly prefix: string;

  /** `prefix`: o mesmo espaço de nomes dos contadores do plugin (`comanda-rl:`). */
  constructor(redis: Redis, prefix = 'comanda-rl:') {
    this.redis = redis;
    this.prefix = prefix;
  }

  async hit(name: string, windowMs: number) {
    const key = `${this.prefix}${name}`;
    // Atómico no servidor: INCR cria a chave a 1; PEXPIRE NX só põe a validade da
    // primeira vez (a janela não se estende a cada pedido).
    const results = await this.redis
      .multi()
      .incr(key)
      .pexpire(key, windowMs, 'NX')
      .pttl(key)
      .exec();
    const count = Number(results?.[0]?.[1] ?? 0);
    const ttl = Number(results?.[2]?.[1] ?? windowMs);
    return { count, resetMs: ttl > 0 ? ttl : windowMs };
  }
}

/**
 * Um `preHandler` que recusa com 429 quando a chave passa de `max` na janela. Se o
 * contador falhar (o Redis caiu), deixa passar: o limite protege, mas não pode ser ele a
 * derrubar o serviço.
 */
export function limitBy(options: {
  counter: HitCounter;
  max: number;
  windowMs: number;
  key: (request: FastifyRequest) => Promise<string>;
  onError?: (error: unknown) => void;
}) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    let result: { count: number; resetMs: number };
    try {
      result = await options.counter.hit(await options.key(request), options.windowMs);
    } catch (error) {
      options.onError?.(error);
      return;
    }
    if (result.count > options.max) {
      reply.header('retry-after', Math.ceil(result.resetMs / 1000));
      throw new HttpError(
        429,
        'Too Many Requests',
        'Demasiadas tentativas. Tenta daqui a um minuto.',
      );
    }
  };
}
