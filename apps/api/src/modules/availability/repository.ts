import type { StoreContext } from '../../platform/tenancy-context.ts';

export interface AvailabilitySnapshot {
  soldOut: ReadonlySet<string>;
  version: number;
}

export interface AvailabilityRepository {
  get(ctx: StoreContext): Promise<AvailabilitySnapshot>;
  /** Esgota ou repõe, e sobe a versão. Idempotente: esgotar duas vezes não duplica. */
  set(ctx: StoreContext, productId: string, soldOut: boolean): Promise<AvailabilitySnapshot>;
}
