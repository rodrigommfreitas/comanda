import type { IncomingHttpHeaders } from 'node:http';
import Stripe from 'stripe';
import { badRequest } from '../../platform/errors.ts';
import type { PaymentProvider, ProviderEvent } from './provider.ts';

export const STRIPE_SIGNATURE_HEADER = 'stripe-signature';

/**
 * How long the Checkout session accepts payment, counted from the intent's creation. Stripe
 * requires at least 30 minutes from the moment of the request; since the session is only
 * requested again while the order is unpaid (up to 15 minutes), 45 always leaves more than 30.
 * A payment after the order expires is refunded on its own (the webhook handles it).
 */
export const CHECKOUT_LIFETIME_MS = 45 * 60 * 1000;

/**
 * The TWO calls we make to the Stripe API. An interface of ours, not the whole SDK
 * client: tests swap it for a fake (no network, no account), and it states exactly what
 * the app asks of Stripe.
 */
export interface StripeApi {
  createCheckoutSession(
    params: Stripe.Checkout.SessionCreateParams,
    idempotencyKey: string,
  ): Promise<{ id: string; url: string | null }>;
  createRefund(params: Stripe.RefundCreateParams, idempotencyKey: string): Promise<void>;
}

/** The real implementation, with the official SDK. */
export function stripeApi(secretKey: string): StripeApi {
  const stripe = new Stripe(secretKey, { maxNetworkRetries: 2, timeout: 10_000 });
  return {
    async createCheckoutSession(params, idempotencyKey) {
      const session = await stripe.checkout.sessions.create(params, { idempotencyKey });
      return { id: session.id, url: session.url };
    },
    async createRefund(params, idempotencyKey) {
      await stripe.refunds.create(params, { idempotencyKey });
    },
  };
}

/**
 * Stripe in test mode, with **hosted Checkout**: the customer pays on a Stripe page, and
 * the card details never go through our app. It returns to `/o/<id>`, but coming back
 * changes nothing: only the webhook, with the signature verified, marks the order paid.
 */
export class StripePaymentProvider implements PaymentProvider {
  readonly name = 'stripe';
  private readonly api: StripeApi;
  private readonly webhookSecret: string;
  private readonly publicUrl: string;

  constructor(options: { api: StripeApi; webhookSecret: string; publicUrl: string }) {
    this.api = options.api;
    this.webhookSecret = options.webhookSecret;
    this.publicUrl = options.publicUrl;
  }

  async createIntent(input: {
    intentId: string;
    orderId: string;
    orderNumber: string;
    amountCents: number;
    currency: string;
    createdAt: Date;
  }) {
    const reference = { intentId: input.intentId, orderId: input.orderId };
    // The idempotency key is the intent, and the parameters are always the same for it
    // (the deadline comes from the intent date, not from "now"): pressing "Pay" again
    // returns the SAME session, not a possible second charge.
    const session = await this.api.createCheckoutSession(
      {
        mode: 'payment',
        // Comes back in the webhook: this is how OUR intent is found.
        client_reference_id: input.intentId,
        metadata: reference,
        payment_intent_data: { metadata: reference },
        // A single line with the total the SERVER computed (menu, store price list, VAT
        // included). The prices are ours; Stripe only charges.
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: input.currency.toLowerCase(),
              unit_amount: input.amountCents,
              product_data: { name: `Pedido ${input.orderNumber}` },
            },
          },
        ],
        success_url: `${this.publicUrl}/o/${input.orderId}`,
        cancel_url: `${this.publicUrl}/o/${input.orderId}`,
        expires_at: Math.floor((input.createdAt.getTime() + CHECKOUT_LIFETIME_MS) / 1000),
      },
      `checkout-${input.intentId}`,
    );
    if (!session.url) throw new Error('Stripe did not return the Checkout URL');
    return { redirectUrl: session.url };
  }

  async refund(input: {
    providerRef: string | null;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<void> {
    if (!input.providerRef) throw new Error('Stripe payment without a reference');
    await this.api.createRefund(
      { payment_intent: input.providerRef, amount: input.amountCents },
      input.idempotencyKey,
    );
  }

  verifyWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): ProviderEvent | null {
    const signature = headers[STRIPE_SIGNATURE_HEADER];
    if (typeof signature !== 'string') throw badRequest('Assinatura em falta');
    let event: Stripe.Event;
    try {
      // HMAC-SHA256 over "<timestamp>.<raw body>", with the "signing secret", and
      // refuses signatures older than 5 minutes: the same design as the simulator.
      event = Stripe.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
    } catch {
      throw badRequest('Assinatura inválida');
    }

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        // "completed" with an asynchronous method may not be paid yet.
        if (session.payment_status !== 'paid') return null;
        return this.fromSession(event.id, 'succeeded', session);
      }
      case 'checkout.session.expired':
        return this.fromSession(event.id, 'failed', event.data.object);
      default:
        return null;
    }
  }

  private fromSession(
    id: string,
    type: ProviderEvent['type'],
    session: Stripe.Checkout.Session,
  ): ProviderEvent | null {
    // A session we did not create (another app on the same test account).
    if (!session.client_reference_id || session.amount_total === null || !session.currency) {
      return null;
    }
    const paymentIntent = session.payment_intent;
    const providerRef = typeof paymentIntent === 'string' ? paymentIntent : paymentIntent?.id;
    return {
      id,
      type,
      intentId: session.client_reference_id,
      amountCents: session.amount_total,
      currency: session.currency.toUpperCase(),
      ...(providerRef ? { providerRef } : {}),
    };
  }
}
