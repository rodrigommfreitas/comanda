import { Type } from 'typebox';
import { Uuid } from './common.ts';

/**
 * Ecrãs sem login de pessoa (plano, §3): emparelhados com uma loja por um código
 * mostrado no próprio ecrã. O tipo decide o que podem fazer (não há papéis).
 */
export const DeviceKind = Type.Union([
  Type.Literal('kiosk'),
  Type.Literal('kds_station'),
  Type.Literal('kds_assembly'),
  Type.Literal('board'),
]);
export type DeviceKind = Type.Static<typeof DeviceKind>;

/** O que o ecrã recebe ao pedir um código: o código a mostrar e até quando vale. */
export const PairingStarted = Type.Object({
  userCode: Type.String({ pattern: '^[0-9]{6}$' }),
  expiresAt: Type.String({ format: 'date-time' }),
});
export type PairingStarted = Type.Static<typeof PairingStarted>;

/** O gerente aprova o código que vê no ecrã, e diz o que esse ecrã vai ser. */
export const ApprovePairing = Type.Object(
  {
    userCode: Type.String({ pattern: '^[0-9]{6}$' }),
    kind: DeviceKind,
    name: Type.String({ minLength: 1, maxLength: 60 }),
    /** Só num KDS de posição: as posições que este ecrã mostra. */
    stationTypeIds: Type.Optional(
      Type.Array(Uuid, { minItems: 1, maxItems: 10, uniqueItems: true }),
    ),
  },
  { additionalProperties: false },
);
export type ApprovePairing = Type.Static<typeof ApprovePairing>;

export const Device = Type.Object({
  id: Uuid,
  storeId: Uuid,
  kind: DeviceKind,
  name: Type.String(),
  stationTypeIds: Type.Array(Uuid),
  /** Só o servidor sabe se já foi reclamado pelo ecrã. */
  claimed: Type.Boolean(),
  lastSeenAt: Type.Optional(Type.String({ format: 'date-time' })),
  createdAt: Type.String({ format: 'date-time' }),
});
export type Device = Type.Static<typeof Device>;
export const DeviceList = Type.Object({ items: Type.Array(Device) });

export const DeviceParams = Type.Object({ sid: Uuid, id: Uuid }, { additionalProperties: false });

/** O próprio ecrã: o que é, e de que loja (para ir sozinho para o ecrã certo). */
export const DeviceSelf = Type.Object({
  id: Uuid,
  storeId: Uuid,
  kind: DeviceKind,
  name: Type.String(),
  stationTypeIds: Type.Array(Uuid),
});
export type DeviceSelf = Type.Static<typeof DeviceSelf>;
