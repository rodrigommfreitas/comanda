/**
 * O inquilino de um pedido (ADR 0002). Vem SEMPRE do `Principal`, nunca do corpo.
 * Todos os métodos de repositório recebem-no como primeiro argumento e acrescentam
 * o filtro sozinhos: não existe `findById(id)` sem contexto.
 */
export interface TenantContext {
  readonly organizationId: string;
  /** Presente quando o recurso pertence a uma loja. */
  readonly storeId?: string;
}

/** Contexto de um recurso que pertence a uma loja. */
export interface StoreContext extends TenantContext {
  readonly storeId: string;
}
