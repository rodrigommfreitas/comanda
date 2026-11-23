import type { BusEvent } from '../eventbus/index.ts';

/**
 * Revogar um dispositivo (ou, mais tarde, remover um membro) tem de fechar as ligações
 * em tempo real que ele já tem abertas, em TODAS as instâncias. Por isso passa pelo
 * EventBus, num canal interno que nenhum cliente pode abrir.
 */
export const PRINCIPALS_CHANNEL = 'principals';

export function principalRevoked(key: string): BusEvent {
  return { type: 'principal.revoked', payload: { key } };
}

/** A chave do principal revogado, se o evento for desse tipo. */
export function revokedKey(event: BusEvent): string | null {
  const { payload } = event;
  if (event.type !== 'principal.revoked' || typeof payload !== 'object' || payload === null)
    return null;
  const key: unknown = Reflect.get(payload, 'key');
  return typeof key === 'string' ? key : null;
}
