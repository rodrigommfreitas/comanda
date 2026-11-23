import type { IncomingHttpHeaders } from 'node:http';

/** Um evento do fornecedor, já verificado e traduzido para o nosso vocabulário. */
export interface ProviderEvent {
  id: string;
  type: 'succeeded' | 'failed';
  intentId: string;
  amountCents: number;
  currency: string;
}

/**
 * O contrato com qualquer fornecedor de pagamentos (plano, §9). Trocar o simulado pela
 * Stripe é trocar a implementação que se passa ao módulo, numa linha.
 */
export interface PaymentProvider {
  readonly name: string;
  /** Para onde o browser vai pagar (a página do fornecedor). */
  createIntent(input: { intentId: string; amountCents: number; currency: string }): Promise<{
    redirectUrl: string;
  }>;
  /**
   * Devolve ao cliente um pagamento que já não tem pedido (chegou depois de o pedido
   * expirar). Lança se o fornecedor recusar.
   */
  refund(input: { intentId: string; amountCents: number; currency: string }): Promise<void>;
  /** Valida a assinatura sobre o CORPO EM BRUTO e devolve o evento. Lança se for inválida. */
  verifyWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): ProviderEvent;
}
