import mongoose, { Schema } from 'mongoose';

/**
 * Private to the `availability` module: one document per store (_id = storeId) with the
 * sold-out products. The plan (§7) put the list in `stores`, but that collection belongs to
 * `tenancy` (ADR 0003). The list is bounded by the catalog size and read on every menu.
 * `version` goes up on every change: it is part of the menu ETag.
 */
const availabilitySchema = new Schema(
  {
    _id: { type: String, required: true },
    organizationId: { type: String, required: true },
    soldOut: { type: [String], default: [] },
    /** The catalog products this store does not serve (the chain policy allows it). */
    disabled: { type: [String], default: [] },
    version: { type: Number, required: true, default: 0 },
  },
  { timestamps: true, versionKey: false },
);

export const AvailabilityModel = mongoose.model('Availability', availabilitySchema);
