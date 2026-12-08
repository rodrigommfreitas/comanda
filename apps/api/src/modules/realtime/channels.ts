import type { ErrorDetail } from '@comanda/contract';
import type { Permission } from '../../platform/permissions.ts';

/** What it takes to open a channel: nothing (public), any role in the store, or a permission. */
export type ChannelRequirement =
  { kind: 'public' } | { kind: 'member' } | { kind: 'permission'; permission: Permission };

export interface ChannelSpec {
  /** The EventBus name, with the store already: the client never picks another channel's store. */
  busChannel: string;
  requirement: ChannelRequirement;
  /** On station channels: which one (a station KDS only opens its own). */
  stationTypeId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A store's channels (plan, §8) and who may open them. The request names only the channel
 * TYPE (`board`, `position:<id>`): the store comes from the address and is added here.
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
