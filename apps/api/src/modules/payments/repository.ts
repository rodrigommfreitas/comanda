import type { StoreContext } from '../../platform/tenancy-context.ts';
import type { ProviderEvent } from './provider.ts';

export type IntentStatus = 'pending' | 'succeeded' | 'failed';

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
}

export interface PaymentRepository {
  createIntent(
    ctx: StoreContext,
    intent: Omit<PaymentIntentRecord, 'organizationId' | 'storeId'>,
  ): Promise<PaymentIntentRecord>;
  findPendingForOrder(ctx: StoreContext, orderId: string): Promise<PaymentIntentRecord | null>;
  /**
   * Exceção ao contexto: o fornecedor só conhece o id da intenção. O inquilino vem
   * da própria intenção, que foi criada com ele.
   */
  findIntentById(intentId: string): Promise<PaymentIntentRecord | null>;
  setIntentStatus(ctx: StoreContext, intentId: string, status: IntentStatus): Promise<void>;
  /**
   * Regista o evento do fornecedor. LANÇA o erro de chave duplicada se já existir
   * (webhook repetido): dentro de uma transação, um erro de escrita aborta-a, por isso
   * não se apanha aqui, mas fora da transação.
   */
  recordEvent(provider: string, event: ProviderEvent): Promise<void>;
  hasEvent(eventId: string): Promise<boolean>;
}
