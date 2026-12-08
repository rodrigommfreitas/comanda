import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Private to the `devices` module.
 *
 * `pairings`: short-lived (10 minutes) and single use. Stores only HASHES: of the screen
 * secret (in its cookie) and of the 6-digit code (which the manager types).
 */
const pairingSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    secretHash: { type: String, required: true },
    userCodeHash: { type: String, required: true },
    status: { type: String, required: true, enum: ['pending', 'approved', 'claimed'] },
    expiresAt: { type: Date, required: true },
    organizationId: { type: String },
    storeId: { type: String },
    deviceId: { type: String },
  },
  { timestamps: true, versionKey: false },
);
pairingSchema.index({ secretHash: 1 }, { unique: true });
// Two waiting screens never have the same code at the same time.
pairingSchema.index(
  { userCodeHash: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
// MongoDB deletes expired codes on its own.
pairingSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/**
 * `devices`: each screen is looked up on its own, by the credential hash, on every request.
 * Revoking deletes the credential (and the screen drops at once).
 */
const deviceSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    organizationId: { type: String, required: true },
    storeId: { type: String, required: true },
    kind: { type: String, required: true, enum: ['kiosk', 'kds_station', 'kds_assembly', 'board'] },
    name: { type: String, required: true },
    stationTypeIds: { type: [String], default: [] },
    credentialHash: { type: String },
    lastSeenAt: { type: Date },
    revokedAt: { type: Date },
  },
  { timestamps: true, versionKey: false },
);
// Only those with a credential enter the index (sparse): unclaimed and revoked ones do not.
deviceSchema.index({ credentialHash: 1 }, { unique: true, sparse: true });
deviceSchema.index({ storeId: 1, createdAt: -1 });

export const PairingModel = mongoose.model('Pairing', pairingSchema);
export const DeviceModel = mongoose.model('Device', deviceSchema);
