import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { placeOrder, seedOrg, type SeededOrder, type SeededOrg } from './helpers/seed.ts';

describe('pagamentos (fornecedor simulado e webhook)', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Pag');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const newOrder = () => placeOrder(ctx.app, org.storeId, org.catalog);
  // `null` = sem cookie nenhum (com `undefined` aplicar-se-ia o valor por omissão).
  const start = (order: SeededOrder, headers: { cookie: string } | null = order.guestHeaders) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/payments`,
      ...(headers ? { headers } : {}),
    });
  const decide = (intentId: string, outcome: 'approve' | 'decline') =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/fake-provider/intents/${intentId}/decision`,
      payload: { outcome },
    });
  const statusOf = async (order: SeededOrder) =>
    (
      await ctx.app.inject({
        method: 'GET',
        url: `/api/orders/${order.id}`,
        headers: order.guestHeaders,
      })
    ).json();
  /** Entrega no webhook um evento assinado pelo "fornecedor". */
  const deliver = (event: {
    id?: string;
    type: 'payment.succeeded' | 'payment.failed';
    intentId: string;
    amountCents: number;
    currency?: string;
  }) => {
    const signed = ctx.modules.payments.provider.signEvent({ currency: 'EUR', ...event });
    return ctx.app.inject({
      method: 'POST',
      url: '/api/payments/webhooks/fake',
      headers: signed.headers,
      payload: signed.body,
    });
  };

  it('só quem fez o pedido o pode pagar (sem o cookie → 404, mesmo a equipa)', async () => {
    const order = await newOrder();
    expect((await start(order, null)).statusCode).toBe(404);
    expect((await start(order, org.owner.headers)).statusCode).toBe(404);
  });

  it('aceitar no fornecedor → webhook → pedido pago, e os ecrãs são avisados', async () => {
    const order = await newOrder();
    const pos = vi.fn();
    const tracking = vi.fn();
    ctx.bus.subscribe(`pos:${org.storeId}`, pos);
    ctx.bus.subscribe(`order:${org.storeId}:${order.id}`, tracking);

    const started = await start(order);
    expect(started.statusCode).toBe(200);
    expect(started.json().redirectUrl).toBe(`/pay/${started.json().intentId}`);
    const decided = await decide(started.json().intentId, 'approve');
    expect(decided.json()).toMatchObject({ status: 'succeeded', returnUrl: `/o/${order.id}` });

    const paid = await statusOf(order);
    expect(paid.status).toBe('paid');
    expect(paid.timeline.map((t: { status: string }) => t.status)).toEqual([
      'awaiting_payment',
      'paid',
    ]);
    await vi.waitFor(() => {
      expect(pos).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'order.changed',
          payload: { orderId: order.id, status: 'paid' },
        }),
      );
      expect(tracking).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'order.status',
          payload: { orderId: order.id, status: 'paid' },
        }),
      );
    });
    // Já pago: não se volta a pagar, nem se decide outra vez.
    expect((await start(order)).statusCode).toBe(409);
    expect((await decide(started.json().intentId, 'approve')).statusCode).toBe(409);
  });

  it('recusar deixa o pedido por pagar, e pode tentar-se outra vez', async () => {
    const order = await newOrder();
    const first = (await start(order)).json().intentId;
    expect((await decide(first, 'decline')).json().status).toBe('failed');
    expect((await statusOf(order)).status).toBe('awaiting_payment');
    const second = (await start(order)).json().intentId;
    expect(second).not.toBe(first);
  });

  it('um webhook repetido é aplicado uma só vez', async () => {
    const order = await newOrder();
    const intentId = (await start(order)).json().intentId;
    const eventId = randomUUID();
    const first = await deliver({
      id: eventId,
      type: 'payment.succeeded',
      intentId,
      amountCents: 750,
    });
    const again = await deliver({
      id: eventId,
      type: 'payment.succeeded',
      intentId,
      amountCents: 750,
    });
    expect([first.statusCode, again.statusCode]).toEqual([200, 200]);
    expect((await statusOf(order)).timeline).toHaveLength(2);
  });

  it('dois webhooks iguais em paralelo: uma só transição', async () => {
    const order = await newOrder();
    const intentId = (await start(order)).json().intentId;
    const eventId = randomUUID();
    const results = await Promise.all([
      deliver({ id: eventId, type: 'payment.succeeded', intentId, amountCents: 750 }),
      deliver({ id: eventId, type: 'payment.succeeded', intentId, amountCents: 750 }),
    ]);
    expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
    const paid = await statusOf(order);
    expect(paid.status).toBe('paid');
    expect(paid.timeline.filter((t: { status: string }) => t.status === 'paid')).toHaveLength(1);
  });

  it('um montante que não bate certo não paga o pedido', async () => {
    const order = await newOrder();
    const intentId = (await start(order)).json().intentId;
    await deliver({ type: 'payment.succeeded', intentId, amountCents: 1 });
    expect((await statusOf(order)).status).toBe('awaiting_payment');
  });

  it('assinatura errada, em falta ou antiga → 400; corpo alterado depois de assinado → 400', async () => {
    const order = await newOrder();
    const intentId = (await start(order)).json().intentId;
    const signed = ctx.modules.payments.provider.signEvent({
      type: 'payment.succeeded',
      intentId,
      amountCents: 750,
      currency: 'EUR',
    });
    const post = (headers: Record<string, string>, payload: string) =>
      ctx.app.inject({ method: 'POST', url: '/api/payments/webhooks/fake', headers, payload });

    expect(
      (await post({ ...signed.headers, 'x-fake-signature': '00'.repeat(32) }, signed.body))
        .statusCode,
    ).toBe(400);
    expect((await post({ 'content-type': 'application/json' }, signed.body)).statusCode).toBe(400);
    expect(
      (await post({ ...signed.headers, 'x-fake-timestamp': '1' }, signed.body)).statusCode,
    ).toBe(400);
    // Os mesmos campos noutra ordem: os bytes mudam e a assinatura deixa de bater.
    const reordered = JSON.stringify(
      Object.fromEntries(Object.entries(JSON.parse(signed.body)).reverse()),
    );
    expect((await post(signed.headers, reordered)).statusCode).toBe(400);
    expect((await statusOf(order)).status).toBe('awaiting_payment');
  });

  it('webhook de uma intenção desconhecida: 200 e nada muda', async () => {
    const res = await deliver({
      type: 'payment.succeeded',
      intentId: randomUUID(),
      amountCents: 750,
    });
    expect(res.statusCode).toBe(200);
  });
});
