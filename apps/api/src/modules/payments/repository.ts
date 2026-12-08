import type { StoreContext } from '../../platform/tenancy-context.ts';
import type { ProviderEvent } from './provider.ts';

export type IntentStatus = 'pending' | 'succeeded' | 'failed' | 'refunded';

/** A payment received at the counter and recorded by a person with `payment:record`. */
export interface CounterPaymentRecord {
  id: string;
  orderId: string;
  method: 'cash' | 'card' | 'mbway';
  amountCents: number;
  /** Cash only: what the customer handed over, and the change. */
  tenderedCents: number | null;
  changeCents: number;
  currency: string;
  /** Who recorded it (kept as a trail, alongside the audit log). */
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
  /** The payment reference at the provider (only once paid, and only with Stripe). */
  providerRef: string | null;
  createdAt: Date;
}

/** How the money goes back: through the provider (online, kiosk terminal) or at the counter. */
export type RefundVia = 'provider' | 'cash' | 'card' | 'mbway';

export interface RefundRecord {
  id: string;
  orderId: string;
  amountCents: number;
  currency: string;
  via: RefundVia;
  /** Provider only: the paid intent being refunded. */
  intentId: string | null;
  reason: string;
  /** The id of who decided (a person) or of the system. */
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
   * Context exception: the provider only knows the intent id. The tenant comes from the
   * intent itself, which was created with it.
   */
  findIntentById(intentId: string): Promise<PaymentIntentRecord | null>;
  /** Changes the status; with `providerRef`, also stores the provider reference. */
  setIntentStatus(
    ctx: StoreContext,
    intentId: string,
    status: IntentStatus,
    providerRef?: string,
  ): Promise<void>;
  /**
   * Records the provider event. THROWS the duplicate key error if it already exists
   * (repeated webhook): inside a transaction a write error aborts it, so it is not
   * caught here, but outside the transaction.
   */
  recordEvent(provider: string, event: ProviderEvent): Promise<void>;
  hasEvent(eventId: string): Promise<boolean>;
  /**
   * Records a counter payment (inside the transaction that marks the order paid).
   * The unique index on `orderId` prevents two records for the same order.
   */
  recordCounterPayment(ctx: StoreContext, payment: CounterPaymentRecord): Promise<void>;
  /** The intent that paid the order (if it was paid through the provider). */
  findSucceededIntent(ctx: StoreContext, orderId: string): Promise<PaymentIntentRecord | null>;
  /** The payment recorded at the counter (if it was paid there). */
  findCounterPayment(ctx: StoreContext, orderId: string): Promise<CounterPaymentRecord | null>;
  /** Records a refund (inside the transaction that adds it to the order). */
  recordRefund(ctx: StoreContext, refund: RefundRecord): Promise<void>;
}
