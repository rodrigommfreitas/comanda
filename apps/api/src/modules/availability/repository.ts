import type { StoreContext } from '../../platform/tenancy-context.ts';

export interface AvailabilitySnapshot {
  /** Esgotados agora (temporário: caixa e cozinha mudam). */
  soldOut: ReadonlySet<string>;
  /** Que esta loja não serve (uma escolha da loja, que fica até se mudar). */
  disabled: ReadonlySet<string>;
  version: number;
}

export interface AvailabilityRepository {
  get(ctx: StoreContext): Promise<AvailabilitySnapshot>;
  /** Esgota ou repõe, e sobe a versão. Idempotente: esgotar duas vezes não duplica. */
  set(ctx: StoreContext, productId: string, soldOut: boolean): Promise<AvailabilitySnapshot>;
  /** Ativa ou desativa nesta loja, e sobe a versão. Idempotente como o `set`. */
  setEnabled(ctx: StoreContext, productId: string, enabled: boolean): Promise<AvailabilitySnapshot>;
}
