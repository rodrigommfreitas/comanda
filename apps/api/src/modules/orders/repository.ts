import type { Order, OrderStatus, Ticket } from '@comanda/contract';
import type { CursorPosition } from '../../platform/cursor.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';

/** O pedido com o que só o servidor vê (nunca sai pela API). */
export interface OrderRecord extends Order {
  organizationId: string;
  accessTokenHash: string;
  requestHash: string;
  /** A conta de quem pediu (online, com sessão). Nunca sai pela API. */
  customerUserId?: string;
}

export type NewOrder = Omit<
  OrderRecord,
  | 'id'
  | 'organizationId'
  | 'storeId'
  | 'createdAt'
  | 'paidAt'
  | 'readyAt'
  | 'tickets'
  | 'refundedCents'
  | 'cancelledAt'
  | 'cancelReason'
> & {
  businessDate: string;
  idempotencyKey: string;
  /** Só no online (o quiosque e a caixa não pedem email). */
  customerEmail: string | null;
};

/** O que sai pela API: sem hashes nem dados internos. */
export function toOrder(record: OrderRecord): Order {
  const {
    organizationId: _o,
    accessTokenHash: _a,
    requestHash: _r,
    customerUserId: _c,
    ...order
  } = record;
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

  /**
   * Pedidos da loja nestes estados, pagos desde `paidSince`, pelo mais antigo pago
   * primeiro. O limite no tempo tira das filas os pedidos esquecidos de outros dias.
   */
  listByStatus(ctx: StoreContext, statuses: OrderStatus[], paidSince: Date): Promise<OrderRecord[]>;
  /** Os pedidos em curso com um ticket desta posição, pagos desde `paidSince`. */
  listForStation(ctx: StoreContext, stationTypeId: string, paidSince: Date): Promise<OrderRecord[]>;
  /**
   * A vista de volume: as unidades de stock pronto desta posição em pedidos pagos desde
   * `since` (e as desde `recentSince`), por produto. Os anulados não contam.
   */
  stockVolume(
    ctx: StoreContext,
    stationTypeId: string,
    since: Date,
    recentSince: Date,
  ): Promise<{ productId: string; name: string; recent: number; window: number }[]>;
  /**
   * A lista da loja, do mais recente para o mais antigo, por cursor. Devolve até
   * `limit + 1`, para se saber se há página seguinte.
   */
  page(
    ctx: StoreContext,
    filter: { status?: OrderStatus | undefined },
    after: CursorPosition | null,
    limit: number,
  ): Promise<OrderRecord[]>;

  /**
   * Anula, só a partir destes estados (o de origem no filtro). Devolve o pedido DEPOIS:
   * é por ele (`paidAt`) que se sabe se havia dinheiro a devolver, e não por uma leitura
   * anterior, que podia já estar desatualizada.
   */
  cancel(ctx: StoreContext, id: string, at: Date, reason: string): Promise<OrderRecord | null>;
  /**
   * Soma um reembolso, só se o pedido estiver num destes estados E o total devolvido não
   * passar o total do pedido (as duas condições no filtro: atómico, mesmo em paralelo).
   */
  addRefund(
    ctx: StoreContext,
    id: string,
    amountCents: number,
    statuses: OrderStatus[],
  ): Promise<OrderRecord | null>;
  /** A fila "a aguardar pagamento" da caixa: os da caixa e os do quiosque com "pagar na caixa". */
  listAwaitingAtCounter(ctx: StoreContext): Promise<OrderRecord[]>;

  /**
   * Exceção ao contexto: é uma tarefa do SISTEMA (o worker), sem principal, que varre
   * todas as lojas. Expira UM pedido por pagar cujo prazo já passou e devolve-o (com o
   * seu inquilino), ou null se não houver mais. O estado de origem está no filtro: duas
   * cópias do worker nunca expiram o mesmo pedido duas vezes.
   */
  expireOneDue(now: Date): Promise<OrderRecord | null>;

  /**
   * Exceção ao contexto de inquilino: o "dono" destes dados é a PESSOA, em todas as
   * cadeias onde pediu. O filtro é a conta, que vem da sessão (como `/me/sessions`).
   * Por cursor, do mais recente; devolve até `limit + 1`.
   */
  pageForCustomer(
    userId: string,
    after: CursorPosition | null,
    limit: number,
  ): Promise<OrderRecord[]>;
  /**
   * Apagar a conta: os pedidos ficam (as contas da loja e os relatórios precisam deles),
   * mas sem a conta, o nome e o email. Devolve quantos mudou.
   */
  forgetCustomer(userId: string): Promise<number>;
  /**
   * RGPD (tarefa do sistema, sem inquilino): os pedidos SEM conta criados antes de
   * `before` perdem o nome e o email. Idempotente: duas cópias do worker não se pisam.
   */
  anonymizeGuestsBefore(before: Date): Promise<number>;
}
