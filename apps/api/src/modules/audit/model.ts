import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Private to the `audit` module. INSERT-only: no route changes or deletes an entry.
 * It grows without bound, so it lives in its own collection (plan, §7).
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
    // Free-form before and after snapshots (Mixed: Mongoose does not validate them).
    before: { type: Schema.Types.Mixed },
    after: { type: Schema.Types.Mixed },
    requestId: { type: String, required: true },
  },
  { versionKey: false },
);
// The query for both scopes, newest first, by cursor (plan, §7).
auditSchema.index({ organizationId: 1, at: -1, _id: -1 });
auditSchema.index({ storeId: 1, at: -1, _id: -1 });

export const AuditModel = mongoose.model('AuditLog', auditSchema, 'auditLog');
