import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StripeApi } from '../src/modules/payments/index.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { pairDevice } from './helpers/devices.ts';
import {
  orderBody,
  placeOrder,
  seedOrg,
  type SeededOrder,
  type SeededOrg,
} from './helpers/seed.ts';

/** O "signing secret" do webhook, só destes testes (a Stripe dá um por endpoint). */
const WEBHOOK_SECRET = 'whsec_testesdocomanda';

/**
 * Uma Stripe falsa: guarda o que a app lhe pediu e responde como a verdadeira. Os
 * webhooks são assinados com o SDK verdadeiro (`generateTestHeaderString`), por isso a
 * verificação da assinatura é a mesma que em produção. Sem rede nem conta.
 */
function fakeStripe() {
  const sessions: { params: Stripe.Checkout.SessionCreateParams; key: string }[] = [];
  const refunds: { params: Stripe.RefundCreateParams; key: string }[] = [];
  const api: StripeApi = {
    async createCheckoutSession(params, key) {
      sessions.push({ params, key });
      const id = `cs_test_${key.replace(/[^A-Za-z0-9]/g, '')}`;
      return { id, url: `https://checkout.stripe.com/c/pay/${id}` };
    },
    async createRefund(params, key) {
      refunds.push({ params, key });
    },
  };
  return { api, sessions, refunds };
}

describe('Stripe em modo de teste (Checkout alojado e webhook)', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  const stripe = fakeStripe();

  beforeAll(async () => {
    ctx = await buildTestApp({
      // A chave só tem de ter o formato: quem fala com a "Stripe" é a falsa.
      env: { STRIPE_SECRET_KEY: 'sk_test_naousada', STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET },
      stripe: stripe.api,
    });
    org = await seedOrg(ctx.app, ctx.modules, 'Stripe');
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(() => {
    stripe.sessions.length = 0;
    stripe.refunds.length = 0;
  });

  const start = (order: SeededOrder) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/payments`,
      headers: order.guestHeaders,
    });
  const statusOf = async (order: SeededOrder) =>
    (await ctx.app.inject({ url: `/api/orders/${order.id}`, headers: order.guestHeaders })).json<{
      status: string;
      totalCents: number;
    }>();

  /** Entrega no webhook um evento da sessão do Checkout, assinado como a Stripe o faz. */
  function deliver(
    type: string,
    session: {
      intentId: string | null;
      amountCents: number;
      currency?: string;
      paymentStatus?: string;
      paymentIntent?: string;
    },
    options: { id?: string; secret?: string } = {},
  ) {
    const payload = JSON.stringify({
      id: options.id ?? `evt_${randomUUID().replace(/-/g, '')}`,
      object: 'event',
      type,
      data: {
        object: {
          id: 'cs_test_qualquer',
          object: 'checkout.session',
          client_reference_id: session.intentId,
          amount_total: session.amountCents,
          currency: session.currency ?? 'eur',
          payment_status: session.paymentStatus ?? 'paid',
          payment_intent: session.paymentIntent ?? 'pi_test_123',
        },
      },
    });
    const signature = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: options.secret ?? WEBHOOK_SECRET,
    });
    return ctx.app.inject({
      method: 'POST',
      url: '/api/payments/webhooks/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
      payload,
    });
  }

  /** Um pedido online à espera, com a sessão do Checkout já criada. */
  async function startedOrder() {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    const started = await start(order);
    expect(started.statusCode, started.body).toBe(200);
    const { intentId } = started.json<{ intentId: string }>();
    const { totalCents } = await statusOf(order);
    return { order, intentId, totalCents };
  }

  it('o pedido online vai para o Checkout da Stripe, com o total do servidor', async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    const res = await start(order);
    expect(res.statusCode, res.body).toBe(200);
    const { intentId, redirectUrl } = res.json();
    expect(redirectUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);

    const first = stripe.sessions[0];
    if (!first) throw new Error('a sessão do Checkout não foi criada');
    const { params, key } = first;
    const { totalCents } = await statusOf(order);
    expect(key).toBe(`checkout-${intentId}`);
    expect(params.client_reference_id).toBe(intentId);
    expect(params.line_items).toEqual([
      {
        quantity: 1,
        price_data: {
          currency: 'eur',
          unit_amount: totalCents,
          product_data: { name: `Pedido ${order.number}` },
        },
      },
    ]);
    expect(params.success_url).toBe(`http://localhost:8080/o/${order.id}`);
    // A Stripe exige pelo menos 30 minutos.
    expect((params.expires_at ?? 0) * 1000 - Date.now()).toBeGreaterThan(30 * 60 * 1000);

    // Carregar outra vez em "Pagar": a MESMA intenção e EXATAMENTE os mesmos parâmetros
    // (a Stripe devolve a mesma sessão pela chave de idempotência).
    const again = await start(order);
    expect(again.json().intentId).toBe(intentId);
    expect(stripe.sessions[1]).toEqual(stripe.sessions[0]);
  });

  it('o webhook com a assinatura certa marca pago, uma só vez', async () => {
    const { order, intentId, totalCents } = await startedOrder();
    const id = `evt_${randomUUID().replace(/-/g, '')}`;
    const first = await deliver(
      'checkout.session.completed',
      { intentId, amountCents: totalCents },
      { id },
    );
    expect(first.statusCode, first.body).toBe(200);
    expect((await statusOf(order)).status).toBe('paid');
    // A Stripe volta a entregar o mesmo evento: 200, e nada muda.
    const second = await deliver(
      'checkout.session.completed',
      { intentId, amountCents: totalCents },
      { id },
    );
    expect(second.statusCode).toBe(200);
    expect((await statusOf(order)).status).toBe('paid');
  });

  it('assinatura errada ou em falta → 400, e o pedido continua por pagar', async () => {
    const { order, intentId, totalCents } = await startedOrder();
    const forged = await deliver(
      'checkout.session.completed',
      { intentId, amountCents: totalCents },
      { secret: 'whsec_outrosegredo' },
    );
    expect(forged.statusCode).toBe(400);
    const unsigned = await ctx.app.inject({
      method: 'POST',
      url: '/api/payments/webhooks/stripe',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(unsigned.statusCode).toBe(400);
    expect((await statusOf(order)).status).toBe('awaiting_payment');
  });

  it('montante diferente, ainda não pago, ou tipo que não interessa: não fica pago', async () => {
    const { order, intentId, totalCents } = await startedOrder();
    const ignored = await deliver('customer.created', { intentId, amountCents: totalCents });
    expect(ignored.statusCode).toBe(200);
    const unpaid = await deliver('checkout.session.completed', {
      intentId,
      amountCents: totalCents,
      paymentStatus: 'unpaid',
    });
    expect(unpaid.statusCode).toBe(200);
    expect((await statusOf(order)).status).toBe('awaiting_payment');

    const wrong = await deliver('checkout.session.completed', {
      intentId,
      amountCents: totalCents - 1,
    });
    expect(wrong.statusCode).toBe(200);
    expect((await statusOf(order)).status).toBe('awaiting_payment');
  });

  it('a página simulada não aprova um pagamento da Stripe (nem o webhook simulado)', async () => {
    const { order, intentId, totalCents } = await startedOrder();
    expect(
      (await ctx.app.inject({ url: `/api/fake-provider/intents/${intentId}` })).statusCode,
    ).toBe(404);
    const decided = await ctx.app.inject({
      method: 'POST',
      url: `/api/fake-provider/intents/${intentId}/decision`,
      payload: { outcome: 'approve' },
    });
    expect(decided.statusCode).toBe(404);
    // Um evento do simulado (assinatura válida dele) para uma intenção da Stripe.
    const signed = ctx.modules.payments.provider.signEvent({
      type: 'payment.succeeded',
      intentId,
      amountCents: totalCents,
      currency: 'EUR',
    });
    const fake = await ctx.app.inject({
      method: 'POST',
      url: '/api/payments/webhooks/fake',
      headers: signed.headers,
      payload: signed.body,
    });
    expect(fake.statusCode).toBe(200);
    expect((await statusOf(order)).status).toBe('awaiting_payment');
  });

  it('sessão expirada: a intenção falha, e "Pagar" outra vez cria uma sessão nova', async () => {
    const { order, intentId, totalCents } = await startedOrder();
    await deliver('checkout.session.expired', {
      intentId,
      amountCents: totalCents,
      paymentStatus: 'unpaid',
    });
    const again = await start(order);
    expect(again.json().intentId).not.toBe(intentId);
    expect(stripe.sessions.at(-1)?.key).toBe(`checkout-${again.json().intentId}`);
  });

  it('o reembolso vai à Stripe pelo payment_intent, com chave de idempotência', async () => {
    const { order, intentId, totalCents } = await startedOrder();
    await deliver('checkout.session.completed', {
      intentId,
      amountCents: totalCents,
      paymentIntent: 'pi_test_reembolso',
    });
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/refunds`,
      headers: org.storeManager.headers,
      payload: { amountCents: 100, reason: 'Faltou a bebida' },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(stripe.refunds).toHaveLength(1);
    expect(stripe.refunds[0]?.params).toEqual({ payment_intent: 'pi_test_reembolso', amount: 100 });
    expect(stripe.refunds[0]?.key).toMatch(/^refund-[0-9a-f-]{36}$/);
  });

  it('pagamento que chega depois de o pedido ser anulado: devolvido pela Stripe', async () => {
    const { order, intentId, totalCents } = await startedOrder();
    const cancelled = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/transitions`,
      headers: org.storeManager.headers,
      payload: { action: 'cancel', reason: 'Cliente desistiu' },
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    await deliver('checkout.session.completed', {
      intentId,
      amountCents: totalCents,
      paymentIntent: 'pi_test_tarde',
    });
    expect((await statusOf(order)).status).toBe('cancelled');
    expect(stripe.refunds).toEqual([
      {
        params: { payment_intent: 'pi_test_tarde', amount: totalCents },
        key: `late-${intentId}`,
      },
    ]);
  });

  it('o quiosque continua no terminal simulado', async () => {
    const kiosk = await pairDevice(ctx.app, org.owner, org.storeId, 'kiosk');
    const created = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/orders`,
      headers: { ...kiosk.headers, 'idempotency-key': randomUUID() },
      payload: orderBody(org.catalog, { customer: undefined }),
    });
    expect(created.statusCode, created.body).toBe(201);
    const cookie = created.cookies.find((c) => c.name === 'comanda_order')?.value ?? '';
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${created.json().id}/payments`,
      headers: { cookie: `comanda_order=${cookie}` },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().redirectUrl).toMatch(/^\/pay\//);
    expect(stripe.sessions).toHaveLength(0);
  });
});

describe('sem a Stripe configurada', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await buildTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('o webhook da Stripe não existe (404), e o online usa o simulado', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/payments/webhooks/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=x' },
      payload: '{}',
    });
    expect(res.statusCode).toBe(404);
    expect(ctx.modules.payments.online).toBe('fake');
  });
});
