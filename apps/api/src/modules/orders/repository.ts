import type { Order } from '@comanda/contract';
import type { StoreContext } from '../../platform/tenancy-context.ts';

/** O pedido com o que só o servidor vê (nunca sai pela API). */
export interface OrderRecord extends Order {
  organizationId: string;
  accessTokenHash: string;
  requestHash: string;
}

export type NewOrder = Omit<
  OrderRecord,
  'id' | 'organizationId' | 'storeId' | 'createdAt' | 'paidAt'
> & {
  businessDate: string;
  idempotencyKey: string;
  customerEmail: string;
};

export interface OrderRepository {
  /** O próximo número do dia (atómico: `$inc` com upsert). */
  nextSequence(ctx: StoreContext, businessDate: string): Promise<number>;
  /** 'duplicate' quando outro pedido com o mesmo Idempotency-Key ganhou a corrida. */
  create(ctx: StoreContext, order: NewOrder): Promise<OrderRecord | 'duplicate'>;
  findByIdempotencyKey(ctx: StoreContext, key: string): Promise<OrderRecord | null>;
  /**
   * Exceção ao contexto: quem pede só tem o id (o convidado não tem inquilino).
   * O serviço AUTORIZA a seguir (token do pedido, ou papel na loja do pedido).
   */
  findByIdForAuthorization(id: string): Promise<OrderRecord | null>;
  setAccessTokenHash(ctx: StoreContext, id: string, hash: string): Promise<void>;
  /** Transição atómica: só muda se o pedido ainda estiver `awaiting_payment`. */
  markPaid(ctx: StoreContext, id: string, at: Date): Promise<OrderRecord | null>;
}
