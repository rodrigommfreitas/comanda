import { Type } from 'typebox';
import { Cents } from './catalog.ts';
import { Uuid } from './common.ts';

export const PaymentIntentParams = Type.Object({ intentId: Uuid }, { additionalProperties: false });

/** The response to "I want to pay": where the browser goes (the provider page). */
export const PaymentStart = Type.Object({
  intentId: Uuid,
  redirectUrl: Type.String(),
});
export type PaymentStart = Type.Static<typeof PaymentStart>;

// ------------------------------------------------------------------ simulated provider
// These routes play the "external provider": in a real payment, they would be Stripe's
// page and servers. They are in the contract so the web app can call them with types.

export const FakeIntentStatus = Type.Union([
  Type.Literal('pending'),
  Type.Literal('succeeded'),
  Type.Literal('failed'),
  // Paid after the order expired: returned to the customer.
  Type.Literal('refunded'),
]);

export const FakeIntent = Type.Object({
  intentId: Uuid,
  amountCents: Cents,
  currency: Type.String(),
  description: Type.String(),
  status: FakeIntentStatus,
  returnUrl: Type.String(),
});
export type FakeIntent = Type.Static<typeof FakeIntent>;

export const FakeDecision = Type.Object(
  { outcome: Type.Union([Type.Literal('approve'), Type.Literal('decline')]) },
  { additionalProperties: false },
);
export type FakeDecision = Type.Static<typeof FakeDecision>;

/** The event the simulated provider signs and delivers to the webhook. */
export const FakeProviderEvent = Type.Object(
  {
    id: Uuid,
    type: Type.Union([Type.Literal('payment.succeeded'), Type.Literal('payment.failed')]),
    intentId: Uuid,
    amountCents: Cents,
    currency: Type.String(),
  },
  { additionalProperties: false },
);
export type FakeProviderEvent = Type.Static<typeof FakeProviderEvent>;

export const WebhookAck = Type.Object({ received: Type.Literal(true) });

/** The provider in the webhook path: each one has its own, with its own signature. */
export const WebhookParams = Type.Object({
  provider: Type.Union([Type.Literal('fake'), Type.Literal('stripe')]),
});
export type WebhookParams = Type.Static<typeof WebhookParams>;
