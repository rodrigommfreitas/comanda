import type { StoreContext } from '../../platform/tenancy-context.ts';

export interface AvailabilitySnapshot {
  /** Sold out right now (temporary: the counter and the kitchen change it). */
  soldOut: ReadonlySet<string>;
  /** Not served by this store (a store choice, which stays until changed). */
  disabled: ReadonlySet<string>;
  version: number;
}

export interface AvailabilityRepository {
  get(ctx: StoreContext): Promise<AvailabilitySnapshot>;
  /** Marks sold out or restocks, and bumps the version. Idempotent: twice does not duplicate. */
  set(ctx: StoreContext, productId: string, soldOut: boolean): Promise<AvailabilitySnapshot>;
  /** Enables or disables in this store, and bumps the version. Idempotent like `set`. */
  setEnabled(ctx: StoreContext, productId: string, enabled: boolean): Promise<AvailabilitySnapshot>;
}
