import mongoose, { Schema } from 'mongoose';

/**
 * Privado ao módulo `availability`: um documento por loja (_id = storeId) com os produtos
 * esgotados. O plano (§7) punha a lista em `stores`, mas essa coleção é do `tenancy`
 * (ADR 0003). A lista é limitada pelo tamanho do catálogo e lida em cada menu.
 * `version` sobe a cada mudança: entra no ETag do menu.
 */
const availabilitySchema = new Schema(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, required: true },
    soldOut: { type: [String], default: [] },
    /** Os produtos do catálogo que esta loja não serve (a política da cadeia deixa). */
    disabled: { type: [String], default: [] },
    version: { type: Number, required: true, default: 0 },
  },
  { timestamps: true, versionKey: false },
);

export const AvailabilityModel = mongoose.model('Availability', availabilitySchema);
