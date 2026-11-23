import type { Order, OrderStatus, Ticket } from '@comanda/contract';
import type { StoreContext } from '../../platform/tenancy-context.ts';

/** O pedido com o que só o servidor vê (nunca sai pela API). */
export interface OrderRecord extends Order {
  organizationId: string;
  accessTokenHash: string;
  requestHash: string;
}

export type NewOrder = Omit<
  OrderRecord,
  'id' | 'organizationId' | 'storeId' | 'createdAt' | 'paidAt' | 'readyAt' | 'tickets'
> & {
  businessDate: string;
  idempotencyKey: string;
  /** Só no online (o quiosque e a caixa não pedem email). */
  customerEmail: string | null;
};

/** O que sai pela API: sem hashes nem dados internos. */
export function toOrder(record: OrderRecord): Order {
  const { organizationId: _o, accessTokenHash: _a, requestHash: _r, ...order } = record;
  return order;
}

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
  /**
   * Transição atómica: só muda se o pedido ainda estiver `awaiting_payment`.
   * Grava os tickets; sem tickets (nada "por pedido") passa logo a `preparing`.
   */
  markPaid(ctx: StoreContext, id: string, at: Date, tickets: Ticket[]): Promise<OrderRecord | null>;

  /**
   * Transições da cozinha. Todas têm o estado de ORIGEM no filtro: devolvem null se o
   * pedido ou o ticket já não estiverem nesse estado (outro clique ganhou → 409).
   */
  startTicket(
    ctx: StoreContext,
    id: string,
    stationTypeId: string,
    at: Date,
  ): Promise<OrderRecord | null>;
  finishTicket(
    ctx: StoreContext,
    id: string,
    stationTypeId: string,
    at: Date,
  ): Promise<OrderRecord | null>;
  /** Só um ticket feito há menos de `since`. */
  undoTicket(
    ctx: StoreContext,
    id: string,
    stationTypeId: string,
    since: Date,
  ): Promise<OrderRecord | null>;
  /** Só se TODOS os tickets estiverem feitos. */
  markReady(ctx: StoreContext, id: string, at: Date): Promise<OrderRecord | null>;
  markCollected(ctx: StoreContext, id: string, at: Date): Promise<OrderRecord | null>;

  /** Pedidos da loja nestes estados, pelo mais antigo pago primeiro. */
  listByStatus(ctx: StoreContext, statuses: OrderStatus[]): Promise<OrderRecord[]>;
  /** Os pedidos em curso com um ticket desta posição. */
  listForStation(ctx: StoreContext, stationTypeId: string): Promise<OrderRecord[]>;
  /** A fila "a aguardar pagamento" da caixa: os da caixa e os do quiosque com "pagar na caixa". */
  listAwaitingAtCounter(ctx: StoreContext): Promise<OrderRecord[]>;

  /**
   * Exceção ao contexto: é uma tarefa do SISTEMA (o worker), sem principal, que varre
   * todas as lojas. Expira UM pedido por pagar cujo prazo já passou e devolve-o (com o
   * seu inquilino), ou null se não houver mais. O estado de origem está no filtro: duas
   * cópias do worker nunca expiram o mesmo pedido duas vezes.
   */
  expireOneDue(now: Date): Promise<OrderRecord | null>;
}
