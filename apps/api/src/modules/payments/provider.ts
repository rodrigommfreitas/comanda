import type { IncomingHttpHeaders } from 'node:http';

/** A provider event, already verified and translated into our vocabulary. */
export interface ProviderEvent {
  id: string;
  type: 'succeeded' | 'failed';
  intentId: string;
  amountCents: number;
  currency: string;
  /**
   * The PROVIDER's payment reference (at Stripe, the `payment_intent`), stored on the
   * intent when it is paid: refunds use it. The simulator has none.
   */
  providerRef?: string;
}

/**
 * The contract with any payment provider (plan, §9). The simulator and Stripe implement
 * it; the service does not know which one it is using.
 */
export interface PaymentProvider {
  readonly name: string;
  /**
   * Where the browser goes to pay (the provider page). Called again for the SAME intent
   * (the customer went back and pressed "Pay" again), it must return the same payment,
   * not create another.
   */
  createIntent(input: {
    intentId: string;
    orderId: string;
    orderNumber: string;
    amountCents: number;
    currency: string;
    /** When the intent was created: the provider may count the deadline from here. */
    createdAt: Date;
  }): Promise<{ redirectUrl: string }>;
  /**
   * Returns money from a payment made through this provider. The idempotency key means
   * repeating the call (a network failure) does not refund twice.
   * Throws if the provider refuses.
   */
  refund(input: {
    intentId: string;
    providerRef: string | null;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<void>;
  /**
   * Validates the signature over the RAW BODY and returns the event. Throws if it is invalid.
   * `null`: the signature is valid, but the event does not interest us (Stripe sends many
   * types); it still answers 200, so the provider does not retry.
   */
  verifyWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): ProviderEvent | null;
}
