import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrdersJobs } from '../src/modules/orders/index.ts';
import { createRecordingBus } from '../src/modules/realtime/index.ts';
import { MemoryEventBus } from '../src/platform/eventbus/index.ts';
import type { LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { orderBody, payOrder, placeOrder, seedOrg, type SeededOrg } from './helpers/seed.ts';
import { openStream, type TestStream } from './helpers/sse.ts';

/**
 * Retomar o SSE com `Last-Event-ID` (plano, §8): cada evento de uma loja tem um número,
 * fica guardado 24 h, e quem religa recebe o que perdeu, ou `resync`.
 */
describe('tempo real: retoma com Last-Event-ID', () => {
  let ctx: TestContext;
  let base: string;
  let a: SeededOrg;
  let b: SeededOrg;
  const open: TestStream[] = [];

  beforeAll(async () => {
    ctx = await buildTestApp();
    a = await seedOrg(ctx.app, ctx.modules, 'ResA');
    b = await seedOrg(ctx.app, ctx.modules, 'ResB');
    base = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  });
  afterAll(async () => {
    for (const s of open) s.close();
    await ctx.close();
  });

  const stream = async (path: string, headers: Record<string, string> = {}) => {
    const s = await openStream(`${base}${path}`, headers);
    open.push(s);
    return s;
  };
  const board = (who: LoggedIn, lastEventId?: string, storeId = a.storeId) =>
    stream(`/api/stores/${storeId}/stream?channels=board`, {
      ...who.headers,
      ...(lastEventId === undefined ? {} : { 'last-event-id': lastEventId }),
    });
  /** Publica como os módulos publicam: pelo bus com registo. */
  const notice = (n: number, storeId = a.storeId, channel = 'board') =>
    ctx.modules.bus.publish(`${channel}:${storeId}`, {
      type: 'board.update',
      payload: { orderId: randomUUID(), number: `T-${n}`, status: 'preparing' },
    });
  const numbers = (s: TestStream) =>
    s.events.filter((e) => e.type === 'board.update').map((e) => e.payload.number);

  it('cada evento leva um id (o seq da loja), sempre a crescer', async () => {
    const s = await board(a.cashier);
    await notice(1);
    await notice(2);
    await s.waitFor((e) => e.payload.number === 'T-2');
    const ids = s.ids.map(Number);
    expect(ids.every((id) => Number.isInteger(id) && id > 0)).toBe(true);
    expect(ids[1]).toBeGreaterThan(ids[0] ?? Infinity);
    // O seq não vai no `data:`: o evento continua a ser o do contrato.
    expect(s.raw()).not.toContain('"seq"');
    s.close();
  });

  it('religar recebe só o que faltou, por ordem: nem outros canais, nem outra loja', async () => {
    const first = await board(a.cashier);
    await notice(10);
    await first.waitFor((e) => e.payload.number === 'T-10');
    const lastId = first.ids.at(-1) ?? '';
    first.close();

    // Enquanto o ecrã está desligado:
    await notice(11);
    await notice(12, a.storeId, 'pos'); // outro canal, que esta ligação não abriu
    await notice(13, b.storeId); // outra loja
    await notice(14);

    const again = await board(a.cashier, lastId);
    await again.waitFor((e) => e.payload.number === 'T-14');
    expect(numbers(again)).toEqual(['T-11', 'T-14']);
    expect(again.ids.map(Number)).toEqual([...again.ids.map(Number)].sort((x, y) => x - y));
  });

  it('um evento publicado durante a retoma chega uma vez: nem perdido, nem repetido', async () => {
    const first = await board(a.cashier);
    await notice(20);
    await first.waitFor((e) => e.payload.number === 'T-20');
    const lastId = first.ids.at(-1) ?? '';
    first.close();
    for (let i = 21; i <= 60; i += 1) await notice(i); // 40 a reenviar

    // Religa e publica logo, sem esperar: os avisos ao vivo cruzam-se com a leitura.
    const reconnecting = board(a.cashier, lastId);
    const live = Promise.all([61, 62, 63].map((n) => notice(n)));
    const again = await reconnecting;
    await live;
    await again.waitFor((e) => e.payload.number === 'T-63');
    await new Promise((r) => setTimeout(r, 100));

    const got = numbers(again);
    expect(new Set(got).size).toBe(got.length); // nenhum repetido
    for (let i = 21; i <= 63; i += 1) expect(got).toContain(`T-${i}`); // nenhum perdido
  });

  it('o intervalo já não está guardado (TTL) → resync', async () => {
    const first = await board(a.cashier);
    await notice(70);
    await first.waitFor((e) => e.payload.number === 'T-70');
    const lastId = first.ids.at(-1) ?? '';
    first.close();
    await notice(71);
    // O TTL apagou os eventos desta loja (aqui, à mão).
    await mongoose.connection.collection('events').deleteMany({ storeId: a.storeId });
    await notice(72);

    const again = await board(a.cashier, lastId);
    await again.waitFor((e) => e.type === 'resync');
    expect(again.events[0]?.type).toBe('resync');
    // Depois do resync, os avisos ao vivo continuam a chegar.
    await notice(73);
    await again.waitFor((e) => e.payload.number === 'T-73');
  });

  it('um id "do futuro" (outra base de dados) → resync, e os avisos seguintes chegam', async () => {
    const again = await board(a.cashier, '999999999');
    await again.waitFor((e) => e.type === 'resync');
    await notice(80);
    await again.waitFor((e) => e.payload.number === 'T-80');
  });

  it('um Last-Event-ID que não é um número é ignorado: ligação nova, sem retoma', async () => {
    const s = await board(a.cashier, 'abc');
    expect(s.status).toBe(200);
    await notice(90);
    await s.waitFor((e) => e.payload.number === 'T-90');
    expect(s.events.some((e) => e.type === 'resync')).toBe(false);
  });

  it('o aviso de outro processo (o worker) também se retoma, mesmo sem chegar ao vivo', async () => {
    const pos = await stream(`/api/stores/${a.storeId}/stream?channels=pos`, a.cashier.headers);
    await notice(100, a.storeId, 'pos');
    await pos.waitFor((e) => e.payload.number === 'T-100');
    const lastId = pos.ids.at(-1) ?? '';
    pos.close();

    const created = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${a.storeId}/pos/orders`,
      headers: { ...a.cashier.headers, 'idempotency-key': randomUUID() },
      payload: orderBody(a.catalog),
    });
    const orderId: string = created.json().id;
    // O worker é outro processo: outro bus (aqui sem Redis, por isso o aviso NÃO chega
    // às ligações desta API), mas com o mesmo registo na base de dados.
    const worker = createOrdersJobs({
      bus: createRecordingBus(new MemoryEventBus(), () => {}),
      now: () => new Date(Date.now() + 11 * 60 * 1000),
    });
    await worker.expireUnpaid();

    const again = await stream(`/api/stores/${a.storeId}/stream?channels=pos`, {
      ...a.cashier.headers,
      'last-event-id': lastId,
    });
    await again.waitFor(
      (e) =>
        e.type === 'order.changed' &&
        e.payload.orderId === orderId &&
        e.payload.status === 'expired',
    );
  });

  it('o acompanhamento de um pedido (cookie do convidado) também retoma', async () => {
    const order = await placeOrder(ctx.app, a.storeId, a.catalog);
    // O último id que o telemóvel viu (o seq é da loja: serve qualquer canal dela).
    const probe = await board(a.cashier);
    await notice(110);
    await probe.waitFor((e) => e.payload.number === 'T-110');
    const lastId = probe.ids.at(-1) ?? '';
    probe.close();
    // Pago enquanto o telemóvel estava sem rede.
    await payOrder(ctx.app, order);
    const again = await stream(`/api/orders/${order.id}/stream`, {
      ...order.guestHeaders,
      'last-event-id': lastId,
    });
    await again.waitFor((e) => e.type === 'order.status' && e.payload.status === 'paid');
    // E nunca recebe os eventos de outros pedidos da mesma loja.
    expect(again.events.every((e) => e.payload.orderId === order.id)).toBe(true);
  });
});
