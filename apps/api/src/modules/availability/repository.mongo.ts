import type { StoreContext } from '../../platform/tenancy-context.ts';
import { AvailabilityModel } from './model.ts';
import type { AvailabilityRepository, AvailabilitySnapshot } from './repository.ts';

type Stored = { soldOut: string[]; disabled?: string[]; version: number };

const FIELDS = { soldOut: 1, disabled: 1, version: 1 } as const;

const toSnapshot = (doc: Stored | null): AvailabilitySnapshot => ({
  soldOut: new Set(doc?.soldOut ?? []),
  disabled: new Set(doc?.disabled ?? []),
  version: doc?.version ?? 0,
});

export class MongoAvailabilityRepository implements AvailabilityRepository {
  async get(ctx: StoreContext) {
    const doc = await AvailabilityModel.findOne(
      { _id: ctx.storeId, organizationId: ctx.organizationId },
      FIELDS,
    ).lean<Stored>();
    return toSnapshot(doc);
  }

  async set(ctx: StoreContext, productId: string, soldOut: boolean) {
    return this.toggle(ctx, 'soldOut', productId, soldOut);
  }

  async setEnabled(ctx: StoreContext, productId: string, enabled: boolean) {
    // Desativar = entrar na lista `disabled`.
    return this.toggle(ctx, 'disabled', productId, !enabled);
  }

  /** Põe ou tira o produto de uma das listas, e sobe a versão (entra no ETag do menu). */
  private async toggle(
    ctx: StoreContext,
    list: 'soldOut' | 'disabled',
    productId: string,
    inList: boolean,
  ) {
    const doc = await AvailabilityModel.findOneAndUpdate(
      { _id: ctx.storeId, organizationId: ctx.organizationId },
      {
        // $addToSet não repete; $pull tira. O documento nasce com a primeira mudança.
        ...(inList ? { $addToSet: { [list]: productId } } : { $pull: { [list]: productId } }),
        $inc: { version: 1 },
      },
      { upsert: true, returnDocument: 'after', projection: FIELDS },
    ).lean<Stored>();
    return toSnapshot(doc);
  }
}
