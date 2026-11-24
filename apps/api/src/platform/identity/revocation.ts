import type { BusEvent } from '../eventbus/index.ts';

/**
 * Revogar um dispositivo, remover um membro ou terminar uma sessão tem de fechar as
 * ligações em tempo real que ele já tem abertas, em TODAS as instâncias. Por isso passa
 * pelo EventBus, num canal interno que nenhum cliente pode abrir.
 */
export const PRINCIPALS_CHANNEL = 'principals';

/**
 * `storeIds`: fecha só as ligações nessas lojas (um membro removido de uma loja continua
 * a ser quem é noutras). Sem ele, fecha todas as ligações do principal.
 */
export function principalRevoked(key: string, storeIds?: readonly string[]): BusEvent {
  return {
    type: 'principal.revoked',
    payload: storeIds === undefined ? { key } : { key, storeIds: [...storeIds] },
  };
}

export interface Revocation {
  key: string;
  /** undefined = todas as ligações do principal. */
  storeIds: readonly string[] | undefined;
}

/** A revogação, se o evento for desse tipo. */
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

/** A chave do principal revogado, se o evento for desse tipo. */
export function revokedKey(event: BusEvent): string | null {
  return revocationOf(event)?.key ?? null;
}
