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

/** The webhook "signing secret", only for these tests (Stripe gives one per endpoint). */
const WEBHOOK_SECRET = 'whsec_testesdocomanda';

/**
 * A fake Stripe: records what the app asked for and answers like the real one. Webhooks
 * are signed with the real SDK (`generateTestHeaderString`), so signature verification
 * is the same as in production. No network, no account.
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

describe('Stripe in test mode (hosted Checkout and webhook)', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  const stripe = fakeStripe();

  beforeAll(async () => {
    ctx = await buildTestApp({
      // The key only needs the right format: the fake is what talks to "Stripe".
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

  /** Delivers a Checkout session event to the webhook, signed the way Stripe signs it. */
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

  /** A waiting online order, with the Checkout session already created. */
  async function startedOrder() {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    const started = await start(order);
    expect(started.statusCode, started.body).toBe(200);
    const { intentId } = started.json<{ intentId: string }>();
    const { totalCents } = await statusOf(order);
    return { order, intentId, totalCents };
  }

  it('sends the online order to Stripe Checkout with the server total', async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    const res = await start(order);
    expect(res.statusCode, res.body).toBe(200);
    const { intentId, redirectUrl } = res.json();
    expect(redirectUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);

    const first = stripe.sessions[0];
    if (!first) throw new Error('the Checkout session was not created');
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
    // Stripe requires at least 30 minutes.
    expect((params.expires_at ?? 0) * 1000 - Date.now()).toBeGreaterThan(30 * 60 * 1000);

    // Pressing "Pay" again: the SAME intent and EXACTLY the same parameters
    // (Stripe returns the same session for the idempotency key).
    const again = await start(order);
    expect(again.json().intentId).toBe(intentId);
    expect(stripe.sessions[1]).toEqual(stripe.sessions[0]);
  });

  it('marks the order paid once on a correctly signed webhook', async () => {
    const { order, intentId, totalCents } = await startedOrder();
    const id = `evt_${randomUUID().replace(/-/g, '')}`;
    const first = await deliver(
      'checkout.session.completed',
      { intentId, amountCents: totalCents },
      { id },
    );
    expect(first.statusCode, first.body).toBe(200);
    expect((await statusOf(order)).status).toBe('paid');
    // Stripe delivers the same event again: 200, and nothing changes.
    const second = await deliver(
      'checkout.session.completed',
      { intentId, amountCents: totalCents },
      { id },
    );
    expect(second.statusCode).toBe(200);
    expect((await statusOf(order)).status).toBe('paid');
  });

  it('returns 400 for a wrong or missing signature, and the order stays unpaid', async () => {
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

  it('does not mark the order paid for a different amount, an unpaid session or an irrelevant event type', async () => {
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

  it('does not let the simulated page (or the simulated webhook) approve a Stripe payment', async () => {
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
    // A simulator event (with its valid signature) for a Stripe intent.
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

  it('fails the intent when the session expires, and "Pay" again creates a new session', async () => {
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

  it('refunds through Stripe by payment_intent, with an idempotency key', async () => {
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

  it('returns through Stripe a payment that arrives after the order was cancelled', async () => {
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

  it('keeps the kiosk on the simulated terminal', async () => {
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

describe('without Stripe configured', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await buildTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('returns 404 for the Stripe webhook, and online uses the simulator', async () => {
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
