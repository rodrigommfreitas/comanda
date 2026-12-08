import type { EventBus } from './event-bus.ts';
import { MemoryEventBus } from './memory.ts';
import { RedisEventBus } from './redis.ts';

export type { BusEvent, BusHandler, EventBus } from './event-bus.ts';
export { MemoryEventBus, RedisEventBus };

/** With `REDIS_URL`, the bus crosses processes; without it, it stays in memory (a single instance). */
export function createEventBus(redisUrl: string | undefined): EventBus {
  return redisUrl ? new RedisEventBus(redisUrl) : new MemoryEventBus();
}
