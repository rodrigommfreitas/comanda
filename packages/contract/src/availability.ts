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

/** Servir ou não um produto do catálogo NESTA loja (se a política da cadeia deixar). */
export const SetProductEnabled = Type.Object(
  { enabled: Type.Boolean() },
  { additionalProperties: false },
);
export type SetProductEnabled = Type.Static<typeof SetProductEnabled>;

export const StoreAvailability = Type.Object({
  soldOut: Type.Array(Uuid),
  /** Os produtos do catálogo que esta loja não serve: não aparecem no menu. */
  disabled: Type.Array(Uuid),
  /** Os produtos do menu em vigor que a loja pode servir (com os desativados). */
  products: Type.Array(Type.Object({ id: Uuid, name: Type.String() })),
  /** Quem pede pode ativar e desativar (a permissão e a política da cadeia). */
  canToggle: Type.Boolean(),
});
export type StoreAvailability = Type.Static<typeof StoreAvailability>;
