import { Type } from 'typebox';
import { Uuid } from './common.ts';

export const AvailabilityParams = Type.Object(
  { sid: Uuid, productId: Uuid },
  { additionalProperties: false },
);

/** Esgotar ou repor um produto nesta loja. */
export const SetAvailability = Type.Object(
  { soldOut: Type.Boolean() },
  { additionalProperties: false },
);
export type SetAvailability = Type.Static<typeof SetAvailability>;

export const StoreAvailability = Type.Object({
  soldOut: Type.Array(Uuid),
});
export type StoreAvailability = Type.Static<typeof StoreAvailability>;
