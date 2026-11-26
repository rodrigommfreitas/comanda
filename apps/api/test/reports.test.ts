import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrderModel } from '../src/modules/orders/model.ts';
import { registerUser, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';

const BURGER = randomUUID();
const SODA = randomUUID();
let sequence = 0;

/** Um pedido escrito diretamente (instantes e fusos exatos), com o mínimo obrigatório. */
function order(
  org: SeededOrg,
  storeId: string,
  o: {
    businessDate: string;
    channel: 'online' | 'kiosk' | 'pos';
    totalCents: number;
    paidAt?: string;
    readyAt?: string;
    collectedAt?: string;
    refundedCents?: number;
    cancelled?: boolean;
    items: { productId: string; name: string; quantity: number; lineTotalCents: number }[];
  },
) {
  sequence += 1;
  return {
    organizationId: org.orgId,
    storeId,
    number: `R-${sequence}`,
    businessDate: o.businessDate,
    status: o.cancelled ? 'cancelled' : o.paidAt ? 'collected' : 'awaiting_payment',
    channel: o.channel,
    fulfillment: 'take_away',
    items: o.items.map((i) => ({
      ...i,
      id: randomUUID(),
      unitPriceCents: Math.round(i.lineTotalCents / i.quantity),
      productionMode: 'no_kitchen',
    })),
    currency: 'EUR',
    totalCents: o.totalCents,
    vatCents: 0,
    menuVersionId: randomUUID(),
    accessTokenHash: 'x',
    idempotencyKey: randomUUID(),
    requestHash: 'x',
    expiresAt: new Date('2026-03-10T00:00:00Z'),
    ...(o.paidAt ? { paidAt: new Date(o.paidAt) } : {}),
    ...(o.readyAt ? { readyAt: new Date(o.readyAt) } : {}),
    ...(o.collectedAt ? { collectedAt: new Date(o.collectedAt) } : {}),
    refundedCents: o.refundedCents ?? 0,
    ...(o.cancelled ? { cancelledAt: new Date(o.paidAt ?? '2026-03-10T00:00:00Z') } : {}),
  };
}

describe('relatórios da loja e da cadeia', () => {
  let ctx: TestContext;
  let a: SeededOrg;
  let b: SeededOrg;
  let nyStoreId: string;
  let analyst: LoggedIn;

  beforeAll(async () => {
    ctx = await buildTestApp();
    ({ a, b } = await seedTwoOrgs(ctx.app, ctx.modules));
    const ny = await ctx.app.inject({
      method: 'POST',
      url: `/api/orgs/${a.orgId}/stores`,
      headers: a.owner.headers,
      payload: { name: 'Loja NY', slug: 'ny', timezone: 'America/New_York' },
    });
    expect(ny.statusCode, ny.body).toBe(201);
    nyStoreId = ny.json().id;
    analyst = await registerUser(ctx.app, 'Analista');
    await ctx.modules.tenancy.service.setOrganizationMember(
      { organizationId: a.orgId },
      analyst.userId,
      'analyst',
    );

    const burger = (quantity: number, cents: number) => ({
      productId: BURGER,
      name: 'Burger',
      quantity,
      lineTotalCents: cents,
    });
    await OrderModel.insertMany([
      // Lisboa, 10 de março (UTC+0 antes da hora de verão): 12:30, pago e levantado.
      order(a, a.storeId, {
        businessDate: '2026-03-10',
        channel: 'online',
        totalCents: 1000,
        paidAt: '2026-03-10T12:30:00Z',
        readyAt: '2026-03-10T12:35:00Z',
        collectedAt: '2026-03-10T12:36:00Z',
        items: [burger(2, 1000)],
      }),
      // Quiosque às 19:10, com um reembolso parcial de 2,00 €.
      order(a, a.storeId, {
        businessDate: '2026-03-10',
        channel: 'kiosk',
        totalCents: 500,
        refundedCents: 200,
        paidAt: '2026-03-10T19:10:00Z',
        readyAt: '2026-03-10T19:20:00Z',
        items: [{ productId: SODA, name: 'Refrigerante', quantity: 1, lineTotalCents: 500 }],
      }),
      // Caixa às 12:45, pago e anulado (reembolsado por inteiro).
      order(a, a.storeId, {
        businessDate: '2026-03-10',
        channel: 'pos',
        totalCents: 800,
        refundedCents: 800,
        cancelled: true,
        paidAt: '2026-03-10T12:45:00Z',
        items: [burger(1, 800)],
      }),
      // Por pagar: não conta.
      order(a, a.storeId, {
        businessDate: '2026-03-10',
        channel: 'online',
        totalCents: 9999,
        items: [burger(9, 9999)],
      }),
      // Nova Iorque: 15:00 UTC = 11:00 locais (já em hora de verão desde 8 de março).
      order(a, nyStoreId, {
        businessDate: '2026-03-10',
        channel: 'online',
        totalCents: 700,
        paidAt: '2026-03-10T15:00:00Z',
        items: [burger(1, 700)],
      }),
      // Dois dias depois: fora do intervalo de 10 a 11.
      order(a, a.storeId, {
        businessDate: '2026-03-12',
        channel: 'pos',
        totalCents: 300,
        paidAt: '2026-03-12T10:00:00Z',
        items: [burger(1, 300)],
      }),
      // Outra organização, no mesmo dia: nunca aparece nos relatórios de A.
      order(b, b.storeId, {
        businessDate: '2026-03-10',
        channel: 'online',
        totalCents: 50_000,
        paidAt: '2026-03-10T12:00:00Z',
        items: [burger(50, 50_000)],
      }),
    ]);
  });
  afterAll(async () => {
    await ctx.close();
  });

  const get = (url: string, who: LoggedIn) =>
    ctx.app.inject({ url: `/api${url}`, headers: who.headers });
  const orgReport = (query: string, who: LoggedIn = analyst) =>
    get(`/orgs/${a.orgId}/reports/summary?${query}`, who);

  it('a cadeia: totais, canais, lojas, horas locais, dias, produtos e tempos', async () => {
    const res = await orgReport('from=2026-03-10&to=2026-03-11');
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json();
    expect(r.currency).toBe('EUR');
    expect(r.totals).toEqual({
      orders: 4,
      grossCents: 3000,
      refundedCents: 1000,
      netCents: 2000,
      averageTicketCents: 750,
    });
    expect(r.byChannel).toEqual([
      { channel: 'online', orders: 2, grossCents: 1700, refundedCents: 0, netCents: 1700 },
      { channel: 'kiosk', orders: 1, grossCents: 500, refundedCents: 200, netCents: 300 },
      { channel: 'pos', orders: 1, grossCents: 800, refundedCents: 800, netCents: 0 },
    ]);
    expect(
      r.byStore.map((s: { storeName: string; orders: number }) => [s.storeName, s.orders]),
    ).toEqual([
      [a.storeName, 3],
      ['Loja NY', 1],
    ]);
    // As horas na hora LOCAL de cada loja: 12h (Lisboa, duas), 19h (Lisboa), 11h (NY).
    expect(r.byHour).toHaveLength(24);
    const hours = Object.fromEntries(
      r.byHour
        .filter((h: { orders: number }) => h.orders > 0)
        .map((h: { hour: number; orders: number }) => [h.hour, h.orders]),
    );
    expect(hours).toEqual({ 11: 1, 12: 2, 19: 1 });
    expect(r.byDay).toEqual([
      { date: '2026-03-10', orders: 4, grossCents: 3000, netCents: 2000 },
      { date: '2026-03-11', orders: 0, grossCents: 0, netCents: 0 },
    ]);
    // O anulado não conta como vendido: 2 + 1 burgers, e o refrigerante.
    expect(r.topProducts).toEqual([
      { productId: BURGER, name: 'Burger', quantity: 3, revenueCents: 1700 },
      { productId: SODA, name: 'Refrigerante', quantity: 1, revenueCents: 500 },
    ]);
    const lisbon = r.times.find((t: { storeId: string }) => t.storeId === a.storeId);
    expect(lisbon.measured).toBe(2);
    expect(lisbon.prepMedianSeconds).toBeGreaterThanOrEqual(300);
    expect(lisbon.prepP90Seconds).toBe(600);
    expect(lisbon.collectMedianSeconds).toBe(60);
  });

  it('o relatório da loja (e o da cadeia filtrado por essa loja) só tem essa loja', async () => {
    const store = await get(
      `/stores/${nyStoreId}/reports/summary?from=2026-03-10&to=2026-03-10`,
      a.owner,
    );
    expect(store.statusCode, store.body).toBe(200);
    expect(store.json().totals.grossCents).toBe(700);
    expect(store.json().byHour[11].orders).toBe(1);
    const filtered = await orgReport(`from=2026-03-10&to=2026-03-10&store=${nyStoreId}`);
    expect(filtered.json().totals).toEqual(store.json().totals);
    expect(filtered.json().byStore).toHaveLength(1);
  });

  it('um intervalo sem pedidos dá zeros (e não um erro)', async () => {
    const r = (await orgReport('from=2025-01-01&to=2025-01-03')).json();
    expect(r.totals).toMatchObject({ orders: 0, grossCents: 0, averageTicketCents: 0 });
    expect(r.byDay).toHaveLength(3);
    expect(r.topProducts).toEqual([]);
  });

  it('intervalos inválidos: fim antes do início, mais de 92 dias, dia que não existe → 422; formato → 400', async () => {
    expect((await orgReport('from=2026-03-11&to=2026-03-10')).statusCode).toBe(422);
    expect((await orgReport('from=2026-01-01&to=2026-04-03')).statusCode).toBe(422);
    expect((await orgReport('from=2026-02-30&to=2026-03-01')).statusCode).toBe(422);
    expect((await orgReport('from=10-03-2026&to=2026-03-11')).statusCode).toBe(400);
    expect((await orgReport('from=2026-03-10')).statusCode).toBe(400);
  });

  it('permissões: analista e dono veem a cadeia; o gerente só a sua loja; a caixa nada', async () => {
    const q = 'from=2026-03-10&to=2026-03-10';
    expect((await orgReport(q, a.owner)).statusCode).toBe(200);
    expect((await get(`/stores/${a.storeId}/reports/summary?${q}`, analyst)).statusCode).toBe(200);
    expect(
      (await get(`/stores/${a.storeId}/reports/summary?${q}`, a.storeManager)).statusCode,
    ).toBe(200);
    expect((await orgReport(q, a.storeManager)).statusCode).toBe(403);
    expect((await get(`/stores/${a.storeId}/reports/summary?${q}`, a.cashier)).statusCode).toBe(
      403,
    );
    // A loja de outra organização no filtro → 404 (e nada de B nos números).
    expect((await orgReport(`${q}&store=${b.storeId}`)).statusCode).toBe(404);
    expect((await orgReport(q)).json().totals.grossCents).toBe(3000);
  });
});
