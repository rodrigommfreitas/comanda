import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Private to the `catalog` module.
 *
 * `catalogs`: one document per organization (_id = organizationId) with the small, bounded
 * lists that are always read together: categories, station types and price lists.
 * The plan (§7) put them in `organizations`, but that collection belongs to `tenancy` (ADR 0003).
 */
const named = { id: { type: String, required: true }, name: { type: String, required: true } };

const catalogSchema = new Schema(
  {
    _id: { type: String, required: true },
    categories: {
      type: [new Schema({ ...named, sortOrder: { type: Number, required: true } }, { _id: false })],
      default: [],
    },
    stationTypes: { type: [new Schema(named, { _id: false })], default: [] },
    priceLists: { type: [new Schema(named, { _id: false })], default: [] },
    activeMenuVersionId: { type: String },
  },
  { timestamps: true, versionKey: false },
);

const priceSchema = new Schema(
  { priceListId: { type: String, required: true }, cents: { type: Number, required: true } },
  { _id: false },
);

const optionSchema = new Schema(
  { ...named, prices: { type: [priceSchema], default: [] } },
  { _id: false },
);

const optionGroupSchema = new Schema(
  {
    ...named,
    minSelect: { type: Number, required: true },
    maxSelect: { type: Number, required: true },
    options: { type: [optionSchema], default: [] },
  },
  { _id: false },
);

/**
 * `products`: the catalog DRAFT. Prices live inside the product, per price list
 * (`prices[]`), not in a separate collection: there are few lists and the price is always
 * read with the product (ADR 0005). In a relational database it would be `product_prices`.
 */
const productSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    organizationId: { type: String, required: true },
    categoryId: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String },
    sortOrder: { type: Number, required: true, default: 0 },
    allergens: { type: [String], default: [] },
    productionMode: {
      type: String,
      required: true,
      enum: ['made_to_order', 'ready_stock', 'no_kitchen'],
    },
    stationTypeId: { type: String },
    imageId: { type: String },
    prices: { type: [priceSchema], default: [] },
    optionGroups: { type: [optionGroupSchema], default: [] },
    archived: { type: Boolean, required: true, default: false },
  },
  { timestamps: true, versionKey: false },
);
// The catalog editor: a category's products, in order.
productSchema.index({ organizationId: 1, categoryId: 1, sortOrder: 1 });

/**
 * `menuVersions`: IMMUTABLE snapshots of the catalog and all prices. Read whole on
 * every menu request and bounded (300 products ≈ 0.5 MB, far below 16 MB).
 * The `snapshot` is stored as it was published: it never changes.
 */
const menuVersionSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    organizationId: { type: String, required: true },
    publishedBy: { type: String, required: true },
    effectiveFrom: { type: Date, required: true },
    /**
     * Waiting for its time (scheduled and not yet activated or cancelled). The worker only
     * reads these: the partial index holds only the pending ones, so it stays tiny.
     */
    pending: { type: Boolean, required: true, default: false },
    activatedAt: { type: Date },
    cancelledAt: { type: Date },
    /** A restored version is a copy of another (the history stays linear). */
    restoredFrom: { type: String },
    productCount: { type: Number, required: true },
    snapshot: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
// The active version and the history, newest first.
menuVersionSchema.index({ organizationId: 1, effectiveFrom: -1 });
// The worker: pending versions whose time has come, across all organizations.
menuVersionSchema.index(
  { effectiveFrom: 1 },
  { name: 'pending_by_time', partialFilterExpression: { pending: true } },
);

export const CatalogModel = mongoose.model('Catalog', catalogSchema);
export const ProductModel = mongoose.model('Product', productSchema);
export const MenuVersionModel = mongoose.model('MenuVersion', menuVersionSchema);
