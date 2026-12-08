import { Type } from 'typebox';
import { Uuid } from './common.ts';

export const AvailabilityParams = Type.Object(
  { sid: Uuid, productId: Uuid },
  { additionalProperties: false },
);

/** Mark a product sold out or restock it in this store. */
export const SetAvailability = Type.Object(
  { soldOut: Type.Boolean() },
  { additionalProperties: false },
);
export type SetAvailability = Type.Static<typeof SetAvailability>;

/** Serve a catalog product in THIS store or not (if the chain policy allows it). */
export const SetProductEnabled = Type.Object(
  { enabled: Type.Boolean() },
  { additionalProperties: false },
);
export type SetProductEnabled = Type.Static<typeof SetProductEnabled>;

export const StoreAvailability = Type.Object({
  soldOut: Type.Array(Uuid),
  /** The catalog products this store does not serve: they are not on the menu. */
  disabled: Type.Array(Uuid),
  /** The products of the active menu the store can serve (including the disabled ones). */
  products: Type.Array(Type.Object({ id: Uuid, name: Type.String() })),
  /** Whether the requester can enable and disable (the permission and the chain policy). */
  canToggle: Type.Boolean(),
});
export type StoreAvailability = Type.Static<typeof StoreAvailability>;
