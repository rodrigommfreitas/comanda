import type { IncomingHttpHeaders } from 'node:http';
import Stripe from 'stripe';
import { badRequest } from '../../platform/errors.ts';
import type { PaymentProvider, ProviderEvent } from './provider.ts';

export const STRIPE_SIGNATURE_HEADER = 'stripe-signature';

/**
 * Quanto tempo a sessão do Checkout aceita pagar, contado da criação da intenção. A Stripe
 * exige pelo menos 30 minutos a partir do momento do pedido; como só se volta a pedir a
 * sessão enquanto o pedido está por pagar (até 15 minutos), 45 dão sempre mais de 30.
 * Um pagamento depois de o pedido expirar é reembolsado sozinho (o webhook trata disso).
 */
export const CHECKOUT_LIFETIME_MS = 45 * 60 * 1000;

/**
 * As DUAS chamadas que fazemos à API da Stripe. Uma interface nossa, e não o cliente
 * inteiro do SDK: os testes trocam-na por uma falsa (sem rede nem conta), e fica escrito
 * exatamente o que a app pede à Stripe.
 */
export interface StripeApi {
  createCheckoutSession(
    params: Stripe.Checkout.SessionCreateParams,
    idempotencyKey: string,
  ): Promise<{ id: string; url: string | null }>;
  createRefund(params: Stripe.RefundCreateParams, idempotencyKey: string): Promise<void>;
}

/** A implementação verdadeira, com o SDK oficial. */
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
 * A Stripe em modo de teste, com o **Checkout alojado**: o cliente paga numa página da
 * Stripe, e os dados do cartão nunca passam pela nossa app. Volta para `/o/<id>`, mas
 * voltar não muda nada: só o webhook, com a assinatura verificada, marca o pedido pago.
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
    // A chave de idempotência é a intenção, e os parâmetros são sempre os mesmos para ela
    // (o prazo vem da data da intenção, e não de "agora"): carregar outra vez em "Pagar"
    // devolve a MESMA sessão, e não uma segunda cobrança possível.
    const session = await this.api.createCheckoutSession(
      {
        mode: 'payment',
        // Volta no webhook: é assim que se encontra a NOSSA intenção.
        client_reference_id: input.intentId,
        metadata: reference,
        payment_intent_data: { metadata: reference },
        // Uma só linha com o total que o SERVIDOR calculou (menu, tabela da loja, IVA
        // incluído). Os preços são nossos; a Stripe só cobra.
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
    if (!session.url) throw new Error('A Stripe não devolveu o endereço do Checkout');
    return { redirectUrl: session.url };
  }

  async refund(input: {
    providerRef: string | null;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<void> {
    if (!input.providerRef) throw new Error('Pagamento da Stripe sem referência');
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
      // HMAC-SHA256 sobre "<timestamp>.<corpo em bruto>", com o "signing secret", e
      // recusa assinaturas com mais de 5 minutos: o mesmo desenho do simulado.
      event = Stripe.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
    } catch {
      throw badRequest('Assinatura inválida');
    }

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        // "completed" com um método assíncrono pode ainda não estar pago.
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
    // Uma sessão que não foi criada por nós (outra app na mesma conta de teste).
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
