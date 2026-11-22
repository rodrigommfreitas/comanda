import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerUser, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { payOrder, placeOrder, seedOrg, type SeededOrder, type SeededOrg } from './helpers/seed.ts';

describe('cozinha: tickets, montagem e ecrã de estado', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  let kitchen: LoggedIn;

  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Coz');
    kitchen = await registerUser(ctx.app, 'Cozinha');
    await ctx.modules.tenancy.service.setStoreMember(
      { organizationId: org.orgId, storeId: org.storeId },
      kitchen.userId,
      'kitchen',
    );
  });
  afterAll(async () => {
    await ctx.close();
  });

  const station = () => org.catalog.stationTypeId;
  const ticket = (order: SeededOrder, action: string, who: LoggedIn = kitchen) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/tickets/${station()}/transitions`,
      headers: who.headers,
      payload: { action },
    });
  const orderAction = (order: SeededOrder, action: 'ready' | 'collect', who: LoggedIn = kitchen) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/transitions`,
      headers: who.headers,
      payload: { action },
    });
  const paidOrder = async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    await payOrder(ctx.app, order);
    return order;
  };

  it('pagar cria um ticket por posição, só com os itens "por pedido"', async () => {
    const order = await paidOrder();
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/orders/${order.id}`,
      headers: order.guestHeaders,
    });
    expect(res.json()).toMatchObject({
      status: 'paid',
      tickets: [{ stationTypeId: station(), status: 'queued', itemIds: [res.json().items[0].id] }],
    });
  });

  it('o ciclo completo: começar → feito → pronto → entregue', async () => {
    const order = await paidOrder();
    const started = await ticket(order, 'start');
    expect(started.statusCode, started.body).toBe(200);
    expect(started.json()).toMatchObject({
      status: 'preparing',
      tickets: [{ status: 'in_progress' }],
    });

    // Pronto antes de a posição acabar → 409 (o servidor volta a verificar o botão).
    expect((await orderAction(order, 'ready')).statusCode).toBe(409);

    expect((await ticket(order, 'done')).json().tickets[0].status).toBe('done');
    const ready = await orderAction(order, 'ready');
    expect(ready.statusCode).toBe(200);
    expect(ready.json().status).toBe('ready');

    // A cozinha não entrega (order:collect é do balcão); o caixa sim.
    expect((await orderAction(order, 'collect')).statusCode).toBe(403);
    const collected = await orderAction(order, 'collect', org.cashier);
    expect(collected.json().status).toBe('collected');
    expect(collected.json().timeline.map((t: { status: string }) => t.status)).toEqual([
      'awaiting_payment',
      'paid',
      'preparing',
      'ready',
      'collected',
    ]);
  });

  it('desfazer um "feito" dentro de 60 s volta a "em preparação"; depois de pronto, não', async () => {
    const order = await paidOrder();
    await ticket(order, 'start');
    await ticket(order, 'done');
    expect((await ticket(order, 'undo')).json().tickets[0].status).toBe('in_progress');
    await ticket(order, 'done');
    await orderAction(order, 'ready');
    expect((await ticket(order, 'undo')).statusCode).toBe(409);
  });

  it('dois "feito" em paralelo: exatamente um 200 e um 409', async () => {
    const order = await paidOrder();
    await ticket(order, 'start');
    const results = await Promise.all([ticket(order, 'done'), ticket(order, 'done')]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });

  it('o caixa não avança tickets (403); quem não é da loja → 404', async () => {
    const order = await paidOrder();
    expect((await ticket(order, 'start', org.cashier)).statusCode).toBe(403);
    const stranger = await registerUser(ctx.app);
    expect((await ticket(order, 'start', stranger)).statusCode).toBe(404);
    expect(
      (await ticket(order, 'start', { userId: '', email: '', headers: { cookie: '' } })).statusCode,
    ).toBe(401);
  });

  it('um pedido por pagar não tem tickets para avançar (404)', async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    expect((await ticket(order, 'start')).statusCode).toBe(404);
  });

  it('as filas: posição, montagem e ecrã de estado (este só com números)', async () => {
    const order = await paidOrder();
    const get = (url: string) => ctx.app.inject({ method: 'GET', url, headers: kitchen.headers });

    const queue = await get(`/api/stores/${org.storeId}/kitchen?station=${station()}`);
    expect(queue.json().items.map((o: { id: string }) => o.id)).toContain(order.id);
    const assembly = await get(`/api/stores/${org.storeId}/assembly`);
    expect(assembly.json().items.map((o: { id: string }) => o.id)).toContain(order.id);

    const board = await get(`/api/stores/${org.storeId}/board`);
    expect(board.json().preparing).toContainEqual({ orderId: order.id, number: order.number });
    expect(board.body).not.toContain('Cliente');

    await ticket(order, 'start');
    await ticket(order, 'done');
    await orderAction(order, 'ready');
    const after = await get(`/api/stores/${org.storeId}/board`);
    expect(after.json().ready[0]).toEqual({ orderId: order.id, number: order.number });
    const queueAfter = await get(`/api/stores/${org.storeId}/kitchen?station=${station()}`);
    expect(queueAfter.json().items.map((o: { id: string }) => o.id)).not.toContain(order.id);
  });

  it('as posições da loja, para o KDS escolher a sua', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/stores/${org.storeId}/stations`,
      headers: kitchen.headers,
    });
    expect(res.json().items).toEqual([{ id: station(), name: 'Grelhador' }]);
  });
});
