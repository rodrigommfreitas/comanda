import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createOrdersJobs } from '../src/modules/orders/index.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { pairDevice, type PairedDevice } from './helpers/devices.ts';
import { orderBody, placeOrder, seedOrg, type SeededOrg } from './helpers/seed.ts';

const MINUTE = 60 * 1000;

/**
 * O worker com um relógio simulado: em vez de esperar 15 minutos, dá-se ao job um
 * `now()` no futuro. A base de dados é a mesma dos testes da API.
 */
describe('worker: expirar os pedidos por pagar', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  let kiosk: PairedDevice;

  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Exp');
    kiosk = await pairDevice(ctx.app, org.owner, org.storeId, 'kiosk');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const jobsAt = (at: Date) => createOrdersJobs({ bus: ctx.bus, now: () => at });
  const statusOf = async (orderId: string) => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/orders/${orderId}`,
      headers: org.cashier.headers,
    });
    return res.json().status;
  };
  const kioskOrder = async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/orders`,
      headers: { ...kiosk.headers, 'idempotency-key': randomUUID() },
      payload: orderBody(org.catalog, { customer: undefined, payAtCounter: true }),
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json().id as string;
  };

  it('o online expira aos 15 minutos, e não antes', async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    const now = Date.now();
    await jobsAt(new Date(now + 14 * MINUTE)).expireUnpaid();
    expect(await statusOf(order.id)).toBe('awaiting_payment');
    await jobsAt(new Date(now + 16 * MINUTE)).expireUnpaid();
    expect(await statusOf(order.id)).toBe('expired');
  });

  it('o do quiosque expira aos 10 minutos, e sai da fila da caixa com um aviso', async () => {
    const orderId = await kioskOrder();
    const published = vi.spyOn(ctx.bus, 'publish');
    await jobsAt(new Date(Date.now() + 11 * MINUTE)).expireUnpaid();
    expect(await statusOf(orderId)).toBe('expired');
    expect(published).toHaveBeenCalledWith(`pos:${org.storeId}`, {
      type: 'order.changed',
      payload: { orderId, status: 'expired' },
    });
    expect(published).toHaveBeenCalledWith(`order:${org.storeId}:${orderId}`, {
      type: 'order.status',
      payload: { orderId, status: 'expired' },
    });
    published.mockRestore();
    const queue = await ctx.app.inject({
      method: 'GET',
      url: `/api/stores/${org.storeId}/pos`,
      headers: org.cashier.headers,
    });
    expect(queue.json().awaitingPayment.map((o: { id: string }) => o.id)).not.toContain(orderId);
  });

  it('um pedido pago nunca expira', async () => {
    // O pedido do seed já está pago.
    await jobsAt(new Date(Date.now() + 60 * MINUTE)).expireUnpaid();
    expect(await statusOf(org.order.id)).not.toBe('expired');
  });

  it('duas cópias do worker ao mesmo tempo: cada pedido expira UMA vez, sem lock', async () => {
    const ids = await Promise.all([1, 2, 3, 4, 5].map(() => kioskOrder()));
    const at = new Date(Date.now() + 11 * MINUTE);
    const published = vi.spyOn(ctx.bus, 'publish');
    const [first, second] = await Promise.all([
      jobsAt(at).expireUnpaid(),
      jobsAt(at).expireUnpaid(),
    ]);
    // Entre as duas, os 5 (e só esses, porque os anteriores já expiraram).
    expect(first + second).toBe(5);
    // Um só aviso por pedido: só quem ganhou o findOneAndUpdate publica.
    for (const orderId of ids) {
      const notices = published.mock.calls.filter(
        ([channel]) => channel === `order:${org.storeId}:${orderId}`,
      );
      expect(notices).toHaveLength(1);
      const order = await ctx.app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}`,
        headers: org.cashier.headers,
      });
      const expired = order
        .json()
        .timeline.filter((t: { status: string }) => t.status === 'expired');
      expect(expired).toHaveLength(1);
    }
    published.mockRestore();
  });

  it('um pagamento que chega depois de expirar é reembolsado, e o pedido continua expirado', async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    const started = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/payments`,
      headers: order.guestHeaders,
    });
    expect(started.statusCode).toBe(200);
    await jobsAt(new Date(Date.now() + 16 * MINUTE)).expireUnpaid();

    // O cliente demorou: só agora aprova no fornecedor.
    const decided = await ctx.app.inject({
      method: 'POST',
      url: `/api/fake-provider/intents/${started.json().intentId}/decision`,
      payload: { outcome: 'approve' },
    });
    expect(decided.json().status).toBe('refunded');
    expect(await statusOf(order.id)).toBe('expired');
  });

  it('a caixa não cobra um pedido expirado (409)', async () => {
    const orderId = await kioskOrder();
    await jobsAt(new Date(Date.now() + 11 * MINUTE)).expireUnpaid();
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/counter-payments`,
      headers: org.cashier.headers,
      payload: { method: 'card' },
    });
    expect(res.statusCode).toBe(409);
  });
});
