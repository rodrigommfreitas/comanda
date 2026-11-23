import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { Value } from 'typebox/value';
import { FakeProviderEvent } from '@comanda/contract';
import { badRequest } from '../../platform/errors.ts';
import type { PaymentProvider, ProviderEvent } from './provider.ts';

/** Uma assinatura com mais de 5 minutos é recusada (contra a repetição de webhooks antigos). */
const MAX_AGE_S = 5 * 60;
export const SIGNATURE_HEADER = 'x-fake-signature';
export const TIMESTAMP_HEADER = 'x-fake-timestamp';

function sign(secret: string, timestamp: string, body: string | Buffer): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');
}

/**
 * O fornecedor simulado, com o mesmo desenho da Stripe: HMAC-SHA256 sobre
 * "<timestamp>.<corpo em bruto>", com um segredo que só o fornecedor e nós conhecemos.
 * Assina-se o corpo EM BRUTO porque reserializar o JSON pode mudar bytes (espaços,
 * ordem das chaves) e a assinatura deixaria de bater.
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
    // A "página do fornecedor" é uma página do nosso web que faz de Stripe Checkout.
    return { redirectUrl: `/pay/${input.intentId}` };
  }

  async refund(): Promise<void> {
    // No simulado não há dinheiro a devolver: o estado `refunded` da intenção é o registo.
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
    // Comparação em tempo constante (e timingSafeEqual exige o mesmo tamanho).
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
      throw badRequest('Assinatura inválida');
    }

    // Só DEPOIS de verificar a assinatura se interpreta o corpo.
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
   * O lado do FORNECEDOR: cria e assina o evento que entregaria no nosso webhook.
   * Na Stripe isto acontece nos servidores deles; aqui serve o simulador e os testes.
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
