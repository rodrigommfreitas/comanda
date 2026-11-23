import type { EventBus } from './event-bus.ts';
import { MemoryEventBus } from './memory.ts';
import { RedisEventBus } from './redis.ts';

export type { BusEvent, BusHandler, EventBus } from './event-bus.ts';
export { MemoryEventBus, RedisEventBus };

/** Com `REDIS_URL`, o bus atravessa processos; sem ele, fica em memória (uma só instância). */
export function createEventBus(redisUrl: string | undefined): EventBus {
  return redisUrl ? new RedisEventBus(redisUrl) : new MemoryEventBus();
}
