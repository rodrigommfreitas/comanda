import type { ProductAvailabilityEvent, StoreAvailability } from '@comanda/contract';
import { notFound } from '../../platform/errors.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import type { AvailabilityRepository, AvailabilitySnapshot } from './repository.ts';

export interface AvailabilityDeps {
  availability: AvailabilityRepository;
  /** O produto está no menu ativo desta loja? (módulo `catalog`) */
  isOnMenu(storeId: string, productId: string): Promise<boolean>;
  bus: EventBus;
}

export function createAvailabilityService(deps: AvailabilityDeps) {
  const { availability, bus } = deps;
  return {
    /** Para o `catalog` (menu e preços do pedido): o que está esgotado, e a versão. */
    snapshot(ctx: StoreContext): Promise<AvailabilitySnapshot> {
      return availability.get(ctx);
    },

    async list(ctx: StoreContext): Promise<StoreAvailability> {
      return { soldOut: [...(await availability.get(ctx)).soldOut] };
    },

    /** Esgotar ou repor: o menu online e os quiosques da loja atualizam-se em direto. */
    async set(ctx: StoreContext, productId: string, soldOut: boolean): Promise<StoreAvailability> {
      if (!(await deps.isOnMenu(ctx.storeId, productId)))
        throw notFound('Produto fora do menu desta loja');
      const snapshot = await availability.set(ctx, productId, soldOut);
      const event: ProductAvailabilityEvent = {
        type: 'product.availability',
        payload: { productId, soldOut },
      };
      await bus.publish(`menu:${ctx.storeId}`, event);
      return { soldOut: [...snapshot.soldOut] };
    },
  };
}

export type AvailabilityService = ReturnType<typeof createAvailabilityService>;
