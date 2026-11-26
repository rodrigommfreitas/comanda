import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { pingMongo } from '../src/platform/db/mongo.ts';
import { MemoryHitCounter, RedisHitCounter } from '../src/platform/rate-limit.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { orderBody, seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';

/** Um pedido online anónimo, como se viesse do IP `ip` (pelo Caddy: X-Forwarded-For). */
function createOrder(ctx: TestContext, org: SeededOrg, ip: string) {
  return ctx.app.inject({
    method: 'POST',
    url: `/api/stores/${org.storeId}/orders`,
    headers: { 'idempotency-key': randomUUID(), 'x-forwarded-for': ip },
    payload: orderBody(org.catalog),
  });
}

describe('limites para criar pedidos', () => {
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

  it('por cliente: o 3.º pedido no mesmo minuto → 429; outro IP continua a poder', async () => {
    expect((await createOrder(ctx, a, '203.0.113.1')).statusCode).toBe(201);
    expect((await createOrder(ctx, a, '203.0.113.1')).statusCode).toBe(201);
    const blocked = await createOrder(ctx, a, '203.0.113.1');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().message).toMatch(/Demasiadas tentativas/);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect((await createOrder(ctx, a, '203.0.113.2')).statusCode).toBe(201);
  });

  it('por organização: clientes diferentes esgotam o limite da cadeia; a outra cadeia não sente', async () => {
    // A organização A já conta 4: o pedido do seed e os 3 aceites no teste anterior (o
    // recusado pelo limite do cliente não chega a contar para a organização). Limite: 5.
    expect((await createOrder(ctx, a, '203.0.113.3')).statusCode).toBe(201);
    const blocked = await createOrder(ctx, a, '203.0.113.4');
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // O vizinho barulhento não abranda a organização B.
    expect((await createOrder(ctx, b, '203.0.113.5')).statusCode).toBe(201);
  });

  it('cada resposta diz qual instância respondeu', async () => {
    const res = await ctx.app.inject({ url: '/api/health' });
    expect(res.headers['x-comanda-instance']).toBe('api-teste');
  });
});

/**
 * Duas instâncias da API com os contadores no MESMO Redis: o limite é da plataforma, e
 * não de cada instância (sem isto, com duas, cada cliente tinha o dobro).
 */
const REDIS_URL = process.env.REDIS_URL;
describe.skipIf(!REDIS_URL)('limites partilhados entre instâncias (Redis)', () => {
  let ctx: TestContext;
  let api1: Awaited<ReturnType<typeof buildApp>>;
  let api2: Awaited<ReturnType<typeof buildApp>>;
  let org: SeededOrg;
  const redis = new Redis(REDIS_URL ?? '');

  beforeAll(async () => {
    // Os dados semeiam-se numa app com os contadores em memória (o seed cria pedidos, e
    // no Redis esses contadores durariam entre execuções).
    ctx = await buildTestApp({ env: { ORDER_RATE_LIMIT_MAX: '2' } });
    ({ a: org } = await seedTwoOrgs(ctx.app, ctx.modules));
    // As duas "instâncias": a mesma base de dados e o mesmo Redis, apps HTTP diferentes.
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

  it('dois pedidos numa instância e o terceiro na outra → 429', async () => {
    // Um IP só deste teste: o Redis é partilhado com outras execuções.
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

describe('MemoryHitCounter (janela fixa)', () => {
  it('conta na janela e recomeça quando ela acaba', async () => {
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
  it('conta no Redis, e a validade não se estende a cada pedido', async () => {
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
