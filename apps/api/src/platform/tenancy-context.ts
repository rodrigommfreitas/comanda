/**
 * A request's tenant (ADR 0002). It ALWAYS comes from the `Principal`, never from the body.
 * Every repository method receives it as the first argument and adds the filter on its
 * own: there is no `findById(id)` without a context.
 */
export interface TenantContext {
  readonly organizationId: string;
  /** Present when the resource belongs to a store. */
  readonly storeId?: string;
}

/** Context of a resource that belongs to a store. */
export interface StoreContext extends TenantContext {
  readonly storeId: string;
}
