import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerUser } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { orderBody, seedOrg, type SeededOrg } from './helpers/seed.ts';

describe('pedidos', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Ped');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const create = (payload: object, key = randomUUID(), headers: Record<string, string> = {}) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/orders`,
      headers: { 'idempotency-key': key, ...headers },
      payload,
    });

  it('cria por pagar, com os preços do servidor, número do dia e cookie preso ao pedido', async () => {
    const res = await create(
      orderBody(org.catalog, {
        items: [
          { productId: org.catalog.productId, optionIds: [org.catalog.optionId], quantity: 2 },
        ],
        expectedTotalCents: (750 + 120) * 2,
      }),
    );
    expect(res.statusCode, res.body).toBe(201);
    const order = res.json();
    expect(order).toMatchObject({
      status: 'awaiting_payment',
      channel: 'online',
      totalCents: 1740,
      vatCents: 200, // 1740 × 13 / 113
      number: expect.stringMatching(/^A-\d{3}$/),
      customerName: 'Cliente',
    });
    expect(order.items[0]).toMatchObject({
      name: org.catalog.productName,
      unitPriceCents: 870,
      options: [{ name: 'Bacon', priceCents: 120 }],
      productionMode: 'made_to_order',
    });
    expect(res.body).not.toContain('accessTokenHash');
    expect(res.body).not.toContain('cliente@exemplo.pt'); // o email não sai na resposta
    const cookie = res.cookies.find((c) => c.name === 'comanda_order');
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: 'Lax',
      path: `/api/orders/${order.id}`,
    });
  });

  it('os números seguem-se na loja', async () => {
    const first = (await create(orderBody(org.catalog))).json().number;
    const second = (await create(orderBody(org.catalog))).json().number;
    expect(Number(second.slice(2))).toBe(Number(first.slice(2)) + 1);
  });

  it('o mesmo Idempotency-Key devolve o mesmo pedido (200), sem criar outro', async () => {
    const key = randomUUID();
    const first = await create(orderBody(org.catalog), key);
    const again = await create(orderBody(org.catalog), key);
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
  });

  it('dois pedidos em paralelo com a mesma chave dão um só pedido', async () => {
    const key = randomUUID();
    const [a, b] = await Promise.all([
      create(orderBody(org.catalog), key),
      create(orderBody(org.catalog), key),
    ]);
    expect(a.json().id).toBe(b.json().id);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 201]);
  });

  it('a mesma chave com outro corpo → 422; sem chave → 400', async () => {
    const key = randomUUID();
    await create(orderBody(org.catalog), key);
    const other = await create(orderBody(org.catalog, { fulfillment: 'eat_in' }), key);
    expect(other.statusCode).toBe(422);
    const noKey = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/orders`,
      payload: orderBody(org.catalog),
    });
    expect(noKey.statusCode).toBe(400);
  });

  it('o browser não manda preços: um preço no item → 400', async () => {
    const res = await create(
      orderBody(org.catalog, {
        items: [{ productId: org.catalog.productId, optionIds: [], quantity: 1, priceCents: 1 }],
      }),
    );
    expect(res.statusCode).toBe(400);
  });

  it('total diferente do calculado (o menu mudou) → 409 com o novo total', async () => {
    const res = await create(orderBody(org.catalog, { expectedTotalCents: 600 }));
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ statusCode: 409, totalCents: 750 });
  });

  it('produto de outra loja ou opção de outro produto → 422', async () => {
    const other = await seedOrg(ctx.app, ctx.modules, 'Out');
    const foreignProduct = await create(
      orderBody(org.catalog, {
        items: [{ productId: other.catalog.productId, optionIds: [], quantity: 1 }],
      }),
    );
    expect(foreignProduct.statusCode).toBe(422);
    const foreignOption = await create(
      orderBody(org.catalog, {
        items: [
          { productId: org.catalog.productId, optionIds: [other.catalog.optionId], quantity: 1 },
        ],
        expectedTotalCents: 870,
      }),
    );
    expect(foreignOption.statusCode).toBe(422);
  });

  it('loja sem menu → 404', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${randomUUID()}/orders`,
      headers: { 'idempotency-key': randomUUID() },
      payload: orderBody(org.catalog),
    });
    expect(res.statusCode).toBe(404);
  });

  describe('ver um pedido', () => {
    const view = (headers?: { cookie: string }) =>
      ctx.app.inject({
        method: 'GET',
        url: `/api/orders/${org.order.id}`,
        ...(headers ? { headers } : {}),
      });

    it('o cliente que o fez vê-o com o cookie do pedido', async () => {
      const res = await view(org.order.guestHeaders);
      expect(res.statusCode).toBe(200);
      expect(res.json().number).toBe(org.order.number);
    });

    it('a equipa da loja (order:view) vê-o', async () => {
      expect((await view(org.cashier.headers)).statusCode).toBe(200);
    });

    it('sem cookie, com o cookie de outro pedido, ou uma pessoa sem papel → 404', async () => {
      expect((await view()).statusCode).toBe(404);
      const another = (await create(orderBody(org.catalog))).cookies.find(
        (c) => c.name === 'comanda_order',
      );
      expect((await view({ cookie: `comanda_order=${another?.value}` })).statusCode).toBe(404);
      const stranger = await registerUser(ctx.app);
      expect((await view(stranger.headers)).statusCode).toBe(404);
    });
  });
});
