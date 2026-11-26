import type { StoreContext } from '../../platform/tenancy-context.ts';
import type { ProviderEvent } from './provider.ts';

export type IntentStatus = 'pending' | 'succeeded' | 'failed' | 'refunded';

/** Um pagamento recebido ao balcão e registado por uma pessoa com `payment:record`. */
export interface CounterPaymentRecord {
  id: string;
  orderId: string;
  method: 'cash' | 'card' | 'mbway';
  amountCents: number;
  /** Só em dinheiro: o que o cliente entregou, e o troco. */
  tenderedCents: number | null;
  changeCents: number;
  currency: string;
  /** Quem registou (fica como rasto, até haver o módulo de auditoria). */
  recordedBy: string;
  recordedAt: Date;
}

export interface PaymentIntentRecord {
  id: string;
  organizationId: string;
  storeId: string;
  orderId: string;
  orderNumber: string;
  provider: string;
  amountCents: number;
  currency: string;
  status: IntentStatus;
  /** A referência do pagamento no fornecedor (só depois de pago, e só na Stripe). */
  providerRef: string | null;
  createdAt: Date;
}

/** Como o dinheiro volta: pelo fornecedor (online, terminal do quiosque) ou ao balcão. */
export type RefundVia = 'provider' | 'cash' | 'card' | 'mbway';

export interface RefundRecord {
  id: string;
  orderId: string;
  amountCents: number;
  currency: string;
  via: RefundVia;
  /** Só pelo fornecedor: a intenção paga que se reembolsa. */
  intentId: string | null;
  reason: string;
  /** O id de quem decidiu (pessoa) ou do sistema. */
  decidedBy: string;
  at: Date;
}

export interface PaymentRepository {
  createIntent(
    ctx: StoreContext,
    intent: Omit<PaymentIntentRecord, 'organizationId' | 'storeId' | 'providerRef' | 'createdAt'>,
  ): Promise<PaymentIntentRecord>;
  findPendingForOrder(ctx: StoreContext, orderId: string): Promise<PaymentIntentRecord | null>;
  /**
   * Exceção ao contexto: o fornecedor só conhece o id da intenção. O inquilino vem
   * da própria intenção, que foi criada com ele.
   */
  findIntentById(intentId: string): Promise<PaymentIntentRecord | null>;
  /** Muda o estado; com `providerRef`, guarda também a referência do fornecedor. */
  setIntentStatus(
    ctx: StoreContext,
    intentId: string,
    status: IntentStatus,
    providerRef?: string,
  ): Promise<void>;
  /**
   * Regista o evento do fornecedor. LANÇA o erro de chave duplicada se já existir
   * (webhook repetido): dentro de uma transação, um erro de escrita aborta-a, por isso
   * não se apanha aqui, mas fora da transação.
   */
  recordEvent(provider: string, event: ProviderEvent): Promise<void>;
  hasEvent(eventId: string): Promise<boolean>;
  /**
   * Regista um pagamento na caixa (dentro da transação que marca o pedido pago).
   * O índice único em `orderId` impede dois registos para o mesmo pedido.
   */
  recordCounterPayment(ctx: StoreContext, payment: CounterPaymentRecord): Promise<void>;
  /** A intenção que pagou o pedido (se foi pago pelo fornecedor). */
  findSucceededIntent(ctx: StoreContext, orderId: string): Promise<PaymentIntentRecord | null>;
  /** O pagamento registado na caixa (se foi pago ao balcão). */
  findCounterPayment(ctx: StoreContext, orderId: string): Promise<CounterPaymentRecord | null>;
  /** Regista um reembolso (dentro da transação que o soma ao pedido). */
  recordRefund(ctx: StoreContext, refund: RefundRecord): Promise<void>;
}
