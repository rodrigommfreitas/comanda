import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Private to the module. Members are EMBEDDED in the organization and the store: they are few
 * (bounded), read on every request to decide the role, and have no life of their own.
 * "Which organizations and stores am I a member of?" is served by the multikey index on members.userId.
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
    /** The store policy (plan, §3): managers may disable products in their store. */
    managersCanDisableProducts: { type: Boolean, default: false },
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
    // Chosen by headquarters (catalog, with `price:edit`); tenancy only stores it.
    priceListId: { type: String },
    members: { type: [storeMemberSchema], default: [] },
  },
  { timestamps: true, versionKey: false },
);
// The store slug is unique WITHIN the organization: the public address is /[org]/[store].
// It starts with organizationId, like every tenant index (ADR 0002).
storeSchema.index({ organizationId: 1, slug: 1 }, { unique: true });
storeSchema.index({ 'members.userId': 1 });

/**
 * Invites (plan, §3): single use, 72 h, only the token SHA-256. They stay one more week
 * after expiring, so whoever opens the link sees "expired" (410) and not "does not exist".
 */
const inviteSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    tokenHash: { type: String, required: true },
    organizationId: { type: String, required: true },
    storeId: { type: String },
    email: { type: String, required: true },
    role: { type: String, required: true },
    invitedBy: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date },
    usedBy: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
// Whoever opens the link looks the invite up by its hash.
inviteSchema.index({ tokenHash: 1 }, { unique: true });
// TTL: deleted one week after expiring.
inviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

export const InviteModel = mongoose.model('Invite', inviteSchema);
export const OrganizationModel = mongoose.model('Organization', organizationSchema);
export const StoreModel = mongoose.model('Store', storeSchema);
