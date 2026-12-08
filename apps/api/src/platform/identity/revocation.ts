import type { BusEvent } from '../eventbus/index.ts';

/**
 * Revoking a device, removing a member or ending a session must close the real-time
 * connections it already has open, on ALL instances. That is why it goes through the
 * EventBus, on an internal channel that no client can open.
 */
export const PRINCIPALS_CHANNEL = 'principals';

/**
 * `storeIds`: closes only the connections in those stores (a member removed from one store
 * is still who they are in others). Without it, closes every connection of the principal.
 */
export function principalRevoked(key: string, storeIds?: readonly string[]): BusEvent {
  return {
    type: 'principal.revoked',
    payload: storeIds === undefined ? { key } : { key, storeIds: [...storeIds] },
  };
}

export interface Revocation {
  key: string;
  /** undefined = every connection of the principal. */
  storeIds: readonly string[] | undefined;
}

/** The revocation, if the event is of that type. */
export function revocationOf(event: BusEvent): Revocation | null {
  const { payload } = event;
  if (event.type !== 'principal.revoked' || typeof payload !== 'object' || payload === null)
    return null;
  const key: unknown = Reflect.get(payload, 'key');
  if (typeof key !== 'string') return null;
  const raw: unknown = Reflect.get(payload, 'storeIds');
  const storeIds = Array.isArray(raw)
    ? raw.filter((id): id is string => typeof id === 'string')
    : undefined;
  return { key, storeIds };
}

/** The revoked principal's key, if the event is of that type. */
export function revokedKey(event: BusEvent): string | null {
  return revocationOf(event)?.key ?? null;
}
