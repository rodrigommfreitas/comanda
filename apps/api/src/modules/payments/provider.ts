import type { IncomingHttpHeaders } from 'node:http';

/** Um evento do fornecedor, já verificado e traduzido para o nosso vocabulário. */
export interface ProviderEvent {
  id: string;
  type: 'succeeded' | 'failed';
  intentId: string;
  amountCents: number;
  currency: string;
  /**
   * A referência do pagamento DO FORNECEDOR (na Stripe, o `payment_intent`), guardada na
   * intenção quando é paga: é com ela que se reembolsa. O simulado não tem.
   */
  providerRef?: string;
}

/**
 * O contrato com qualquer fornecedor de pagamentos (plano, §9). O simulado e a Stripe
 * implementam-no; o serviço não sabe qual está a usar.
 */
export interface PaymentProvider {
  readonly name: string;
  /**
   * Para onde o browser vai pagar (a página do fornecedor). Chamado outra vez para a MESMA
   * intenção (o cliente voltou atrás e carregou outra vez em "Pagar"), tem de devolver o
   * mesmo pagamento, e não criar outro.
   */
  createIntent(input: {
    intentId: string;
    orderId: string;
    orderNumber: string;
    amountCents: number;
    currency: string;
    /** Quando a intenção foi criada: o fornecedor pode contar o prazo a partir daqui. */
    createdAt: Date;
  }): Promise<{ redirectUrl: string }>;
  /**
   * Devolve dinheiro de um pagamento feito por este fornecedor. A chave de idempotência
   * faz com que repetir a chamada (uma falha de rede) não devolva duas vezes.
   * Lança se o fornecedor recusar.
   */
  refund(input: {
    intentId: string;
    providerRef: string | null;
    amountCents: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<void>;
  /**
   * Valida a assinatura sobre o CORPO EM BRUTO e devolve o evento. Lança se for inválida.
   * `null`: a assinatura é válida, mas o evento não nos interessa (a Stripe envia muitos
   * tipos); responde-se 200 na mesma, para o fornecedor não voltar a tentar.
   */
  verifyWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): ProviderEvent | null;
}
