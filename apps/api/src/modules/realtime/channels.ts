import type { ErrorDetail } from '@comanda/contract';
import type { Permission } from '../../platform/permissions.ts';

/** O que é preciso para abrir um canal: nada (público), qualquer papel na loja, ou uma permissão. */
export type ChannelRequirement =
  { kind: 'public' } | { kind: 'member' } | { kind: 'permission'; permission: Permission };

export interface ChannelSpec {
  /** O nome no EventBus, já com a loja: o cliente nunca escolhe a loja de outro canal. */
  busChannel: string;
  requirement: ChannelRequirement;
  /** Nos canais de posição: qual (um KDS de posição só abre as suas). */
  stationTypeId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Os canais de uma loja (plano, §8) e quem os pode abrir. O pedido diz só o TIPO de
 * canal (`board`, `position:<id>`): a loja vem do endereço e entra aqui.
 */
export function parseChannels(raw: string, storeId: string): ChannelSpec[] | ErrorDetail {
  const names = [
    ...new Set(
      raw
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
    ),
  ];
  if (names.length === 0 || names.length > 10) {
    return { field: 'querystring/channels', rule: 'count', message: 'Entre 1 e 10 canais' };
  }
  const specs: ChannelSpec[] = [];
  for (const name of names) {
    if (name === 'menu') {
      specs.push({ busChannel: `menu:${storeId}`, requirement: { kind: 'public' } });
    } else if (name === 'board') {
      specs.push({ busChannel: `board:${storeId}`, requirement: { kind: 'member' } });
    } else if (name === 'assembly') {
      specs.push({
        busChannel: `assembly:${storeId}`,
        requirement: { kind: 'permission', permission: 'order:ready' },
      });
    } else if (name === 'pos') {
      specs.push({
        busChannel: `pos:${storeId}`,
        requirement: { kind: 'permission', permission: 'payment:record' },
      });
    } else if (name.startsWith('position:') && UUID.test(name.slice('position:'.length))) {
      const stationTypeId = name.slice('position:'.length);
      specs.push({
        busChannel: `position:${storeId}:${stationTypeId}`,
        requirement: { kind: 'permission', permission: 'ticket:advance' },
        stationTypeId,
      });
    } else {
      return {
        field: 'querystring/channels',
        rule: 'channel',
        message: `Canal desconhecido: ${name}`,
      };
    }
  }
  return specs;
}
