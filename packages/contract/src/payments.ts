import { Type } from 'typebox';
import { Cents } from './catalog.ts';
import { Uuid } from './common.ts';

export const PaymentIntentParams = Type.Object({ intentId: Uuid }, { additionalProperties: false });

/** A resposta a "quero pagar": para onde o browser vai (a página do fornecedor). */
export const PaymentStart = Type.Object({
  intentId: Uuid,
  redirectUrl: Type.String(),
});
export type PaymentStart = Type.Static<typeof PaymentStart>;

// ------------------------------------------------------------------ fornecedor simulado
// Estas rotas fazem de "fornecedor externo": num pagamento real, seriam a página e os
// servidores da Stripe. Estão no contrato para o web as poder chamar com tipos.

export const FakeIntentStatus = Type.Union([
  Type.Literal('pending'),
  Type.Literal('succeeded'),
  Type.Literal('failed'),
  // Pago depois de o pedido expirar: devolvido ao cliente.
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

/** O evento que o fornecedor simulado assina e entrega no webhook. */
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

/** O fornecedor no caminho do webhook: cada um tem o seu, com a sua assinatura. */
export const WebhookParams = Type.Object({
  provider: Type.Union([Type.Literal('fake'), Type.Literal('stripe')]),
});
export type WebhookParams = Type.Static<typeof WebhookParams>;
