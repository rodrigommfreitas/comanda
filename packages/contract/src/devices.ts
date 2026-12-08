import { Type } from 'typebox';
import { Uuid } from './common.ts';

/**
 * Screens without a person logging in (plan, §3): paired with a store through a code
 * shown on the screen itself. The type decides what they can do (there are no roles).
 */
export const DeviceKind = Type.Union([
  Type.Literal('kiosk'),
  Type.Literal('kds_station'),
  Type.Literal('kds_assembly'),
  Type.Literal('board'),
]);
export type DeviceKind = Type.Static<typeof DeviceKind>;

/** What the screen gets when asking for a code: the code to show and until when it is valid. */
export const PairingStarted = Type.Object({
  userCode: Type.String({ pattern: '^[0-9]{6}$' }),
  expiresAt: Type.String({ format: 'date-time' }),
});
export type PairingStarted = Type.Static<typeof PairingStarted>;

/** The manager approves the code shown on the screen, and says what that screen will be. */
export const ApprovePairing = Type.Object(
  {
    userCode: Type.String({ pattern: '^[0-9]{6}$' }),
    kind: DeviceKind,
    name: Type.String({ minLength: 1, maxLength: 60 }),
    /** Only on a station KDS: the stations this screen shows. */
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
  /** Only the server knows whether the screen has claimed it. */
  claimed: Type.Boolean(),
  lastSeenAt: Type.Optional(Type.String({ format: 'date-time' })),
  createdAt: Type.String({ format: 'date-time' }),
});
export type Device = Type.Static<typeof Device>;
export const DeviceList = Type.Object({ items: Type.Array(Device) });

export const DeviceParams = Type.Object({ sid: Uuid, id: Uuid }, { additionalProperties: false });

/** The screen itself: what it is, and which store (to go to the right screen on its own). */
export const DeviceSelf = Type.Object({
  id: Uuid,
  storeId: Uuid,
  kind: DeviceKind,
  name: Type.String(),
  stationTypeIds: Type.Array(Uuid),
});
export type DeviceSelf = Type.Static<typeof DeviceSelf>;
