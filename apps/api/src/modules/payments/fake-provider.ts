import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { Value } from 'typebox/value';
import { FakeProviderEvent } from '@comanda/contract';
import { badRequest } from '../../platform/errors.ts';
import type { PaymentProvider, ProviderEvent } from './provider.ts';

/** A signature older than 5 minutes is refused (against replaying old webhooks). */
const MAX_AGE_S = 5 * 60;
export const SIGNATURE_HEADER = 'x-fake-signature';
export const TIMESTAMP_HEADER = 'x-fake-timestamp';

function sign(secret: string, timestamp: string, body: string | Buffer): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');
}

/**
 * The simulated provider, with the same design as Stripe: HMAC-SHA256 over
 * "<timestamp>.<raw body>", with a secret only the provider and we know.
 * The RAW body is signed because re-serializing the JSON may change bytes (spaces,
 * key order) and the signature would no longer match.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';
  private readonly secret: string;
  private readonly now: () => Date;

  constructor(secret: string, now: () => Date = () => new Date()) {
    this.secret = secret;
    this.now = now;
  }

  async createIntent(input: { intentId: string }) {
    // The "provider page" is a page of our web app that plays Stripe Checkout.
    return { redirectUrl: `/pay/${input.intentId}` };
  }

  async refund(): Promise<void> {
    // The simulator has no money to return: the intent's `refunded` status is the record.
  }

  verifyWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): ProviderEvent {
    const signature = headers[SIGNATURE_HEADER];
    const timestamp = headers[TIMESTAMP_HEADER];
    if (typeof signature !== 'string' || typeof timestamp !== 'string') {
      throw badRequest('Assinatura em falta');
    }
    const age = this.now().getTime() / 1000 - Number(timestamp);
    if (!Number.isFinite(age) || age > MAX_AGE_S || age < -MAX_AGE_S) {
      throw badRequest('Assinatura expirada');
    }
    const expected = Buffer.from(sign(this.secret, timestamp, rawBody), 'hex');
    const received = Buffer.from(signature, 'hex');
    // Constant-time comparison (and timingSafeEqual requires the same length).
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
      throw badRequest('Assinatura inválida');
    }

    // The body is only parsed AFTER the signature is verified.
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw badRequest('Corpo inválido');
    }
    if (!Value.Check(FakeProviderEvent, parsed)) throw badRequest('Evento desconhecido');
    return {
      id: parsed.id,
      type: parsed.type === 'payment.succeeded' ? 'succeeded' : 'failed',
      intentId: parsed.intentId,
      amountCents: parsed.amountCents,
      currency: parsed.currency,
    };
  }

  /**
   * The PROVIDER side: creates and signs the event it would deliver to our webhook.
   * At Stripe this happens on their servers; here it serves the simulator and the tests.
   */
  signEvent(event: Omit<FakeProviderEvent, 'id'> & { id?: string }): {
    body: string;
    headers: Record<string, string>;
  } {
    const full: FakeProviderEvent = { ...event, id: event.id ?? randomUUID() };
    const body = JSON.stringify(full);
    const timestamp = String(Math.floor(this.now().getTime() / 1000));
    return {
      body,
      headers: {
        'content-type': 'application/json',
        [TIMESTAMP_HEADER]: timestamp,
        [SIGNATURE_HEADER]: sign(this.secret, timestamp, body),
      },
    };
  }
}
