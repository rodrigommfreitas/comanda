import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Privado ao módulo `catalog`.
 *
 * `catalogs`: um documento por organização (_id = organizationId) com as listas pequenas
 * e limitadas que se leem sempre juntas: categorias, tipos de posição e tabelas de preços.
 * O plano (§7) punha-as em `organizations`, mas essa coleção é do `tenancy` (ADR 0003).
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
 * `products`: o RASCUNHO do catálogo. Os preços vivem dentro do produto, por tabela
 * (`prices[]`), e não numa coleção à parte: são poucas tabelas e o preço lê-se sempre
 * com o produto (ADR 0005). Numa base relacional seria `product_prices`.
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
// O editor do catálogo: os produtos de uma categoria, pela ordem.
productSchema.index({ organizationId: 1, categoryId: 1, sortOrder: 1 });

/**
 * `menuVersions`: fotografias IMUTÁVEIS do catálogo e de todos os preços. Lidas inteiras
 * em cada pedido de menu e limitadas (300 produtos ≈ 0,5 MB, muito abaixo dos 16 MB).
 * O `snapshot` é guardado tal como foi publicado: nunca é alterado.
 */
const menuVersionSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    organizationId: { type: String, required: true },
    publishedBy: { type: String, required: true },
    effectiveFrom: { type: Date, required: true },
    /**
     * À espera da sua hora (agendada e ainda não ativada nem cancelada). O worker só lê
     * estas: o índice parcial tem só as pendentes, por isso fica minúsculo.
     */
    pending: { type: Boolean, required: true, default: false },
    activatedAt: { type: Date },
    cancelledAt: { type: Date },
    /** Uma versão reposta é uma cópia de outra (o histórico fica linear). */
    restoredFrom: { type: String },
    productCount: { type: Number, required: true },
    snapshot: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
// A versão em vigor e o histórico, da mais recente para a mais antiga.
menuVersionSchema.index({ organizationId: 1, effectiveFrom: -1 });
// O worker: as versões pendentes cuja hora chegou, de todas as organizações.
menuVersionSchema.index(
  { effectiveFrom: 1 },
  { name: 'pending_by_time', partialFilterExpression: { pending: true } },
);

export const CatalogModel = mongoose.model('Catalog', catalogSchema);
export const ProductModel = mongoose.model('Product', productSchema);
export const MenuVersionModel = mongoose.model('MenuVersion', menuVersionSchema);
