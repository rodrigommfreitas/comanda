import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { pingMongo } from '../src/platform/db/mongo.ts';
import { MemoryHitCounter, RedisHitCounter } from '../src/platform/rate-limit.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { orderBody, seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';

/** An anonymous online order, as if coming from IP `ip` (through Caddy: X-Forwarded-For). */
function createOrder(ctx: TestContext, org: SeededOrg, ip: string) {
  return ctx.app.inject({
    method: 'POST',
    url: `/api/stores/${org.storeId}/orders`,
    headers: { 'idempotency-key': randomUUID(), 'x-forwarded-for': ip },
    payload: orderBody(org.catalog),
  });
}

describe('order creation limits', () => {
  let ctx: TestContext;
  let a: SeededOrg;
  let b: SeededOrg;

  beforeAll(async () => {
    ctx = await buildTestApp({
      env: { ORDER_RATE_LIMIT_MAX: '2', ORG_ORDER_RATE_LIMIT_MAX: '5', INSTANCE_ID: 'api-teste' },
    });
    ({ a, b } = await seedTwoOrgs(ctx.app, ctx.modules));
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('returns 429 on the 3rd order from the same client in a minute, while another IP still can', async () => {
    expect((await createOrder(ctx, a, '203.0.113.1')).statusCode).toBe(201);
    expect((await createOrder(ctx, a, '203.0.113.1')).statusCode).toBe(201);
    const blocked = await createOrder(ctx, a, '203.0.113.1');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().message).toMatch(/Demasiadas tentativas/);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect((await createOrder(ctx, a, '203.0.113.2')).statusCode).toBe(201);
  });

  it('exhausts the chain limit with different clients, without affecting another chain', async () => {
    // Organization A already counts 4: the seed order and the 3 accepted in the previous test
    // (the one refused by the client limit never counts for the organization). Limit: 5.
    expect((await createOrder(ctx, a, '203.0.113.3')).statusCode).toBe(201);
    const blocked = await createOrder(ctx, a, '203.0.113.4');
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // The noisy neighbour does not slow organization B down.
    expect((await createOrder(ctx, b, '203.0.113.5')).statusCode).toBe(201);
  });

  it('says which instance answered in every response', async () => {
    const res = await ctx.app.inject({ url: '/api/health' });
    expect(res.headers['x-comanda-instance']).toBe('api-teste');
  });
});

/**
 * Two API instances with the counters in the SAME Redis: the limit belongs to the platform,
 * not to each instance (otherwise, with two, each client would get double).
 */
const REDIS_URL = process.env.REDIS_URL;
describe.skipIf(!REDIS_URL)('limites partilhados entre instâncias (Redis)', () => {
  let ctx: TestContext;
  let api1: Awaited<ReturnType<typeof buildApp>>;
  let api2: Awaited<ReturnType<typeof buildApp>>;
  let org: SeededOrg;
  const redis = new Redis(REDIS_URL ?? '');

  beforeAll(async () => {
    // Data is seeded in an app with in-memory counters (the seed creates orders, and in
    // Redis those counters would survive between runs).
    ctx = await buildTestApp({ env: { ORDER_RATE_LIMIT_MAX: '2' } });
    ({ a: org } = await seedTwoOrgs(ctx.app, ctx.modules));
    // The two "instances": the same database and the same Redis, different HTTP apps.
    const instance = (id: string) =>
      buildApp({
        config: { ...ctx.config, INSTANCE_ID: id },
        bus: ctx.bus,
        probes: { mongo: pingMongo },
        modules: ctx.modules,
        rateLimitRedis: redis,
      });
    api1 = await instance('api-1');
    api2 = await instance('api-2');
  });
  afterAll(async () => {
    await api1.close();
    await api2.close();
    await ctx.close();
    await redis.quit();
  });

  it('returns 429 for two orders on one instance and the third on the other', async () => {
    // An IP only this test uses: Redis is shared with other runs.
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    await redis.del(`comanda-rl:order:ip:${ip}`);
    const send = (app: typeof api1) =>
      app.inject({
        method: 'POST',
        url: `/api/stores/${org.storeId}/orders`,
        headers: { 'idempotency-key': randomUUID(), 'x-forwarded-for': ip },
        payload: orderBody(org.catalog),
      });
    expect((await send(api1)).statusCode).toBe(201);
    expect((await send(api1)).statusCode).toBe(201);
    const third = await send(api2);
    expect(third.headers['x-comanda-instance']).toBe('api-2');
    expect(third.statusCode).toBe(429);
  });
});

describe('MemoryHitCounter (fixed window)', () => {
  it('counts within the window and starts over when it ends', async () => {
    let now = 0;
    const counter = new MemoryHitCounter(() => now);
    expect((await counter.hit('k', 1000)).count).toBe(1);
    now = 999;
    const second = await counter.hit('k', 1000);
    expect(second).toEqual({ count: 2, resetMs: 1 });
    now = 1000;
    expect((await counter.hit('k', 1000)).count).toBe(1);
  });
});

describe.skipIf(!REDIS_URL)('RedisHitCounter', () => {
  it('counts in Redis without extending the expiry on each request', async () => {
    const redis = new Redis(REDIS_URL ?? '');
    const counter = new RedisHitCounter(redis, 'comanda-rl-teste:');
    const name = randomUUID();
    const key = `comanda-rl-teste:${name}`;
    try {
      expect((await counter.hit(name, 60_000)).count).toBe(1);
      const second = await counter.hit(name, 60_000);
      expect(second.count).toBe(2);
      expect(second.resetMs).toBeLessThanOrEqual(60_000);
      await expect(redis.pttl(key)).resolves.toBeGreaterThan(0);
    } finally {
      await redis.del(key);
      await redis.quit();
    }
  });
});
