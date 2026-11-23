import type { StoreContext } from '../../platform/tenancy-context.ts';
import { AvailabilityModel } from './model.ts';
import type { AvailabilityRepository, AvailabilitySnapshot } from './repository.ts';

type Stored = { soldOut: string[]; version: number };

const toSnapshot = (doc: Stored | null): AvailabilitySnapshot => ({
  soldOut: new Set(doc?.soldOut ?? []),
  version: doc?.version ?? 0,
});

export class MongoAvailabilityRepository implements AvailabilityRepository {
  async get(ctx: StoreContext) {
    const doc = await AvailabilityModel.findOne(
      { _id: ctx.storeId, organizationId: ctx.organizationId },
      { soldOut: 1, version: 1 },
    ).lean<Stored>();
    return toSnapshot(doc);
  }

  async set(ctx: StoreContext, productId: string, soldOut: boolean) {
    const doc = await AvailabilityModel.findOneAndUpdate(
      { _id: ctx.storeId, organizationId: ctx.organizationId },
      {
        // $addToSet não repete; $pull tira. O documento nasce com a primeira mudança.
        ...(soldOut ? { $addToSet: { soldOut: productId } } : { $pull: { soldOut: productId } }),
        $inc: { version: 1 },
      },
      { upsert: true, returnDocument: 'after', projection: { soldOut: 1, version: 1 } },
    ).lean<Stored>();
    return toSnapshot(doc);
  }
}
