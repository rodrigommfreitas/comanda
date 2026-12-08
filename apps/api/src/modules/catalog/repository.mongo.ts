import type { Category, PriceList, Product, StationType, UpdateCategory } from '@comanda/contract';
import type { TenantContext } from '../../platform/tenancy-context.ts';
import { CatalogModel, MenuVersionModel, ProductModel } from './model.ts';
import type {
  CatalogData,
  CatalogRepository,
  MenuSnapshot,
  MenuVersionRecord,
  MenuVersionRepository,
  ProductData,
  ProductRepository,
} from './repository.ts';

type StoredCatalog = {
  _id: string;
  categories: Category[];
  stationTypes: StationType[];
  priceLists: PriceList[];
  activeMenuVersionId?: string;
};

export class MongoCatalogRepository implements CatalogRepository {
  async get(ctx: TenantContext): Promise<CatalogData> {
    const doc = await CatalogModel.findById(ctx.organizationId).lean<StoredCatalog>();
    return {
      // Sorting here sorts an embedded list of ONE document (dozens of items), not
      // query results: MongoDB would only do it with an aggregation.
      categories: [...(doc?.categories ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
      stationTypes: doc?.stationTypes ?? [],
      priceLists: doc?.priceLists ?? [],
      activeMenuVersionId: doc?.activeMenuVersionId,
    };
  }

  // The catalog document is born with the first write (upsert).
  private async push(ctx: TenantContext, field: string, value: object) {
    await CatalogModel.updateOne(
      { _id: ctx.organizationId },
      { $push: { [field]: value } },
      { upsert: true },
    );
  }

  /** Changes fields of an embedded list element, by its id, and returns it. */
  private async setInList<T extends { id: string }>(
    ctx: TenantContext,
    field: 'categories' | 'stationTypes' | 'priceLists',
    id: string,
    patch: Record<string, unknown>,
  ): Promise<T | null> {
    const $set = Object.fromEntries(
      Object.entries(patch).map(([key, value]) => [`${field}.$.${key}`, value]),
    );
    const doc = await CatalogModel.findOneAndUpdate(
      { _id: ctx.organizationId, [`${field}.id`]: id },
      { $set },
      { returnDocument: 'after', projection: { [`${field}.$`]: 1 } },
    ).lean<Record<string, T[]>>();
    return doc?.[field]?.[0] ?? null;
  }

  private async pull(ctx: TenantContext, field: string, id: string) {
    const res = await CatalogModel.updateOne(
      { _id: ctx.organizationId, [`${field}.id`]: id },
      { $pull: { [field]: { id } } },
    );
    return res.modifiedCount > 0;
  }

  addCategory(ctx: TenantContext, category: Category) {
    return this.push(ctx, 'categories', category);
  }
  updateCategory(ctx: TenantContext, id: string, patch: UpdateCategory) {
    return this.setInList<Category>(ctx, 'categories', id, patch);
  }
  removeCategory(ctx: TenantContext, id: string) {
    return this.pull(ctx, 'categories', id);
  }
  addStationType(ctx: TenantContext, stationType: StationType) {
    return this.push(ctx, 'stationTypes', stationType);
  }
  renameStationType(ctx: TenantContext, id: string, name: string) {
    return this.setInList<StationType>(ctx, 'stationTypes', id, { name });
  }
  removeStationType(ctx: TenantContext, id: string) {
    return this.pull(ctx, 'stationTypes', id);
  }
  addPriceList(ctx: TenantContext, priceList: PriceList) {
    return this.push(ctx, 'priceLists', priceList);
  }
  renamePriceList(ctx: TenantContext, id: string, name: string) {
    return this.setInList<PriceList>(ctx, 'priceLists', id, { name });
  }

  async setActiveVersion(ctx: TenantContext, versionId: string) {
    await CatalogModel.updateOne(
      { _id: ctx.organizationId },
      { $set: { activeMenuVersionId: versionId } },
      { upsert: true },
    );
  }

  async swapActiveVersion(ctx: TenantContext, expected: string | undefined, next: string) {
    const res = await CatalogModel.updateOne(
      {
        _id: ctx.organizationId,
        activeMenuVersionId: expected === undefined ? { $exists: false } : expected,
      },
      { $set: { activeMenuVersionId: next } },
    );
    return res.modifiedCount > 0;
  }
}

type StoredProduct = ProductData & {
  _id: string;
  archived: boolean;
  updatedAt: Date;
};

function toProduct(doc: StoredProduct): Product {
  return {
    id: doc._id,
    categoryId: doc.categoryId,
    name: doc.name,
    ...(doc.description ? { description: doc.description } : {}),
    sortOrder: doc.sortOrder,
    allergens: doc.allergens,
    productionMode: doc.productionMode,
    ...(doc.stationTypeId ? { stationTypeId: doc.stationTypeId } : {}),
    ...(doc.imageId ? { imageId: doc.imageId } : {}),
    prices: doc.prices,
    optionGroups: doc.optionGroups,
    archived: doc.archived,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** `undefined` is not stored: an optional field that no longer exists is removed ($unset). */
function toWrite(data: ProductData) {
  const { description, stationTypeId, imageId, ...rest } = data;
  return {
    $set: {
      ...rest,
      ...(description ? { description } : {}),
      ...(stationTypeId ? { stationTypeId } : {}),
      ...(imageId ? { imageId } : {}),
    },
    $unset: {
      ...(description ? {} : { description: 1 }),
      ...(stationTypeId ? {} : { stationTypeId: 1 }),
      ...(imageId ? {} : { imageId: 1 }),
    },
  };
}

export class MongoProductRepository implements ProductRepository {
  async list(ctx: TenantContext, filter: { includeArchived: boolean }) {
    const docs = await ProductModel.find({
      organizationId: ctx.organizationId,
      ...(filter.includeArchived ? {} : { archived: false }),
    })
      .sort({ categoryId: 1, sortOrder: 1, name: 1 })
      .lean<StoredProduct[]>();
    return docs.map(toProduct);
  }

  async findById(ctx: TenantContext, id: string) {
    const doc = await ProductModel.findOne({
      _id: id,
      organizationId: ctx.organizationId,
    }).lean<StoredProduct>();
    return doc ? toProduct(doc) : null;
  }

  async create(ctx: TenantContext, data: ProductData) {
    const doc = await ProductModel.create({ ...data, organizationId: ctx.organizationId });
    return toProduct(doc.toObject<StoredProduct>());
  }

  async replace(ctx: TenantContext, id: string, data: ProductData) {
    const doc = await ProductModel.findOneAndUpdate(
      { _id: id, organizationId: ctx.organizationId },
      toWrite(data),
      { returnDocument: 'after', runValidators: true },
    ).lean<StoredProduct>();
    return doc ? toProduct(doc) : null;
  }

  async archive(ctx: TenantContext, id: string) {
    const res = await ProductModel.updateOne(
      { _id: id, organizationId: ctx.organizationId },
      { $set: { archived: true } },
    );
    return res.matchedCount > 0;
  }

  async countActiveUsing(
    ctx: TenantContext,
    ref: { categoryId: string } | { stationTypeId: string },
  ) {
    return ProductModel.countDocuments({
      organizationId: ctx.organizationId,
      archived: false,
      ...ref,
    });
  }
}

type StoredMenuVersion = {
  _id: string;
  organizationId: string;
  publishedBy: string;
  effectiveFrom: Date;
  productCount: number;
  pending?: boolean;
  activatedAt?: Date;
  cancelledAt?: Date;
  restoredFrom?: string;
  snapshot: MenuSnapshot;
};

/** Everything but the snapshot (which may be hundreds of KB). */
const RECORD_FIELDS = {
  organizationId: 1,
  publishedBy: 1,
  effectiveFrom: 1,
  productCount: 1,
  pending: 1,
  activatedAt: 1,
  cancelledAt: 1,
  restoredFrom: 1,
} as const;

function toRecord(doc: Omit<StoredMenuVersion, 'snapshot'>): MenuVersionRecord {
  return {
    id: doc._id,
    publishedBy: doc.publishedBy,
    effectiveFrom: doc.effectiveFrom.toISOString(),
    productCount: doc.productCount,
    // Versions from before this slice lack the field: none of them is pending.
    pending: doc.pending ?? false,
    activatedAt: doc.activatedAt?.toISOString(),
    cancelledAt: doc.cancelledAt?.toISOString(),
    restoredFrom: doc.restoredFrom,
  };
}

export class MongoMenuVersionRepository implements MenuVersionRepository {
  async create(
    ctx: TenantContext,
    input: {
      snapshot: MenuSnapshot;
      publishedBy: string;
      effectiveFrom: Date;
      pending: boolean;
      restoredFrom?: string;
    },
  ) {
    // Model.create(array) picks up the transaction session through AsyncLocalStorage.
    const [doc] = await MenuVersionModel.create([
      {
        ...input,
        organizationId: ctx.organizationId,
        productCount: input.snapshot.products.length,
        ...(input.pending ? {} : { activatedAt: input.effectiveFrom }),
      },
    ]);
    if (!doc) throw new Error('Menu version not created');
    return toRecord(doc.toObject<StoredMenuVersion>());
  }

  async findSnapshot(ctx: TenantContext, id: string) {
    const doc = await MenuVersionModel.findOne(
      { _id: id, organizationId: ctx.organizationId },
      { snapshot: 1 },
    ).lean<Pick<StoredMenuVersion, 'snapshot'>>();
    return doc?.snapshot ?? null;
  }

  async findRecord(ctx: TenantContext, id: string) {
    const doc = await MenuVersionModel.findOne(
      { _id: id, organizationId: ctx.organizationId },
      RECORD_FIELDS,
    ).lean<Omit<StoredMenuVersion, 'snapshot'>>();
    return doc ? toRecord(doc) : null;
  }

  async list(ctx: TenantContext, limit: number) {
    const docs = await MenuVersionModel.find({ organizationId: ctx.organizationId }, RECORD_FIELDS)
      .sort({ effectiveFrom: -1, createdAt: -1 })
      .limit(limit)
      .lean<Omit<StoredMenuVersion, 'snapshot'>[]>();
    return docs.map(toRecord);
  }

  async cancel(ctx: TenantContext, id: string, at: Date) {
    const res = await MenuVersionModel.updateOne(
      { _id: id, organizationId: ctx.organizationId, pending: true },
      { $set: { pending: false, cancelledAt: at } },
    );
    return res.modifiedCount > 0;
  }

  async duePending(ctx: TenantContext, now: Date) {
    const docs = await MenuVersionModel.find(
      { organizationId: ctx.organizationId, pending: true, effectiveFrom: { $lte: now } },
      RECORD_FIELDS,
    )
      .sort({ effectiveFrom: -1, createdAt: -1 })
      .lean<Omit<StoredMenuVersion, 'snapshot'>[]>();
    return docs.map(toRecord);
  }

  async markActivated(ctx: TenantContext, ids: string[], at: Date) {
    await MenuVersionModel.updateMany(
      { _id: { $in: ids }, organizationId: ctx.organizationId, pending: true },
      { $set: { pending: false, activatedAt: at } },
    );
  }

  async nextDueOrganization(now: Date) {
    const doc = await MenuVersionModel.findOne(
      { pending: true, effectiveFrom: { $lte: now } },
      { organizationId: 1 },
    )
      .sort({ effectiveFrom: 1 })
      .lean<Pick<StoredMenuVersion, 'organizationId'>>();
    return doc?.organizationId ?? null;
  }
}
