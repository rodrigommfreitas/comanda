import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Privado ao módulo `audit`. Só de INSERÇÃO: nenhuma rota altera ou apaga uma entrada.
 * Cresce sem limite, por isso vive numa coleção própria (plano, §7).
 */
const auditSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    organizationId: { type: String, required: true },
    storeId: { type: String },
    at: { type: Date, required: true },
    action: { type: String, required: true },
    actor: {
      kind: { type: String, required: true, enum: ['user', 'device', 'system'] },
      id: { type: String, required: true },
    },
    target: {
      type: { type: String, required: true },
      id: { type: String, required: true },
      label: { type: String },
    },
    reason: { type: String },
    // Fotografias livres do antes e do depois (Mixed: o Mongoose não as valida).
    before: { type: Schema.Types.Mixed },
    after: { type: Schema.Types.Mixed },
    requestId: { type: String, required: true },
  },
  { versionKey: false },
);
// A consulta dos dois âmbitos, mais recente primeiro, por cursor (plano, §7).
auditSchema.index({ organizationId: 1, at: -1, _id: -1 });
auditSchema.index({ storeId: 1, at: -1, _id: -1 });

export const AuditModel = mongoose.model('AuditLog', auditSchema, 'auditLog');
