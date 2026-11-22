import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Privado ao módulo. Os membros são EMBEBIDOS na organização e na loja: são poucos
 * (limitados), lidos em cada pedido para decidir o papel, e não têm vida própria.
 * "De que organizações e lojas sou membro?" é servido pelo índice multikey em members.userId.
 */
const orgMemberSchema = new Schema(
  {
    userId: { type: String, required: true },
    role: { type: String, required: true, enum: ['org_owner', 'menu_manager', 'analyst'] },
  },
  { _id: false },
);

const storeMemberSchema = new Schema(
  {
    userId: { type: String, required: true },
    role: { type: String, required: true, enum: ['store_manager', 'cashier', 'kitchen'] },
  },
  { _id: false },
);

const organizationSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    name: { type: String, required: true },
    slug: { type: String, required: true },
    currency: { type: String, required: true, default: 'EUR' },
    members: { type: [orgMemberSchema], default: [] },
  },
  { timestamps: true, versionKey: false },
);
organizationSchema.index({ slug: 1 }, { unique: true });
organizationSchema.index({ 'members.userId': 1 });

const storeSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    organizationId: { type: String, required: true },
    name: { type: String, required: true },
    slug: { type: String, required: true },
    timezone: { type: String, required: true },
    orderPrefix: { type: String, required: true },
    // Escolhida pela sede (catalog, com `price:edit`); o tenancy só a guarda.
    priceListId: { type: String },
    members: { type: [storeMemberSchema], default: [] },
  },
  { timestamps: true, versionKey: false },
);
// O slug da loja é único DENTRO da organização: o endereço público é /[org]/[loja].
// Começa por organizationId, como todos os índices de inquilino (ADR 0002).
storeSchema.index({ organizationId: 1, slug: 1 }, { unique: true });
storeSchema.index({ 'members.userId': 1 });

export const OrganizationModel = mongoose.model('Organization', organizationSchema);
export const StoreModel = mongoose.model('Store', storeSchema);
