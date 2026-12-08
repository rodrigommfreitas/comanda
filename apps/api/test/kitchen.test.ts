import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerUser, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { payOrder, placeOrder, seedOrg, type SeededOrder, type SeededOrg } from './helpers/seed.ts';

describe('kitchen: tickets, assembly and status board', () => {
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

  it('creates one ticket per station on payment, only with "made to order" items', async () => {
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

  it('runs the full cycle: start → done → ready → collected', async () => {
    const order = await paidOrder();
    const started = await ticket(order, 'start');
    expect(started.statusCode, started.body).toBe(200);
    expect(started.json()).toMatchObject({
      status: 'preparing',
      tickets: [{ status: 'in_progress' }],
    });

    // Ready before the station is done → 409 (the server re-checks the button).
    expect((await orderAction(order, 'ready')).statusCode).toBe(409);

    expect((await ticket(order, 'done')).json().tickets[0].status).toBe('done');
    const ready = await orderAction(order, 'ready');
    expect(ready.statusCode).toBe(200);
    expect(ready.json().status).toBe('ready');

    // The kitchen does not hand over (order:collect belongs to the counter); the cashier does.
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

  it('undoes a "done" within 60 s back to "preparing", but not after ready', async () => {
    const order = await paidOrder();
    await ticket(order, 'start');
    await ticket(order, 'done');
    expect((await ticket(order, 'undo')).json().tickets[0].status).toBe('in_progress');
    await ticket(order, 'done');
    await orderAction(order, 'ready');
    expect((await ticket(order, 'undo')).statusCode).toBe(409);
  });

  it('returns exactly one 200 and one 409 when two "done" run in parallel', async () => {
    const order = await paidOrder();
    await ticket(order, 'start');
    const results = await Promise.all([ticket(order, 'done'), ticket(order, 'done')]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });

  it('returns 403 to a cashier advancing tickets, and 404 to someone outside the store', async () => {
    const order = await paidOrder();
    expect((await ticket(order, 'start', org.cashier)).statusCode).toBe(403);
    const stranger = await registerUser(ctx.app);
    expect((await ticket(order, 'start', stranger)).statusCode).toBe(404);
    expect(
      (await ticket(order, 'start', { userId: '', email: '', headers: { cookie: '' } })).statusCode,
    ).toBe(401);
  });

  it('returns 404 for tickets of an unpaid order', async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    expect((await ticket(order, 'start')).statusCode).toBe(404);
  });

  it('serves the station, assembly and status board queues (the board only with numbers)', async () => {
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

  it('lists the store stations for the KDS to pick from', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/stores/${org.storeId}/stations`,
      headers: kitchen.headers,
    });
    expect(res.json().items).toEqual([{ id: station(), name: 'Grelhador' }]);
  });
});
