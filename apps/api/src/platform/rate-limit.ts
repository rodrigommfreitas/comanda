import type { Redis } from 'ioredis';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { HttpError } from './errors.ts';

/**
 * A counter per key and per fixed window (e.g. "orders of this organization this minute").
 *
 * Why not `@fastify/rate-limit`: the plugin applies ONE limit per request (it marks the
 * request after the first), and creating an order has two: per client (the plugin) and per
 * organization (this one). A fixed window is simpler than a sliding one; the cost is that,
 * at the boundary between two minutes, up to 2× the limit can get through. For a brake on
 * abuse, that is enough.
 */
export interface HitCounter {
  /** Counts one more and returns the total in this window and the ms until it ends. */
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

/** In Redis: every API instance counts together. */
export class RedisHitCounter implements HitCounter {
  private readonly redis: Redis;
  private readonly prefix: string;

  /** `prefix`: the same namespace as the plugin counters (`comanda-rl:`). */
  constructor(redis: Redis, prefix = 'comanda-rl:') {
    this.redis = redis;
    this.prefix = prefix;
  }

  async hit(name: string, windowMs: number) {
    const key = `${this.prefix}${name}`;
    // Atomic on the server: INCR creates the key at 1; PEXPIRE NX only sets the expiry
    // the first time (the window does not extend on each request).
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
 * A `preHandler` that refuses with 429 when the key goes over `max` in the window. If the
 * counter fails (Redis is down), it lets requests through: the limit protects the service,
 * but must not be what takes it down.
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
