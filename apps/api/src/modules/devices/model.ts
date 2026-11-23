import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Privado ao módulo `devices`.
 *
 * `pairings`: vida curta (10 minutos) e uso único. Guarda só HASHES: do segredo do ecrã
 * (no cookie dele) e do código de 6 dígitos (que o gerente escreve).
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
// Dois ecrãs à espera nunca têm o mesmo código ao mesmo tempo.
pairingSchema.index(
  { userCodeHash: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
// O MongoDB apaga os códigos expirados sozinho.
pairingSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/**
 * `devices`: cada ecrã é procurado sozinho, pelo hash da credencial, em cada pedido.
 * Revogar apaga a credencial (e o ecrã cai na hora).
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
// Só os que têm credencial entram no índice (sparse): os por reclamar e os revogados não.
deviceSchema.index({ credentialHash: 1 }, { unique: true, sparse: true });
deviceSchema.index({ storeId: 1, createdAt: -1 });

export const PairingModel = mongoose.model('Pairing', pairingSchema);
export const DeviceModel = mongoose.model('Device', deviceSchema);
