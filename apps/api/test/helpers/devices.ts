import type { DeviceKind } from '@comanda/contract';
import { expect } from 'vitest';
import type { App } from '../../src/app.ts';
import type { LoggedIn } from './auth.ts';

/** A screen that asked for a code and is waiting (its pairing cookie). */
export interface PendingScreen {
  userCode: string;
  pairingHeaders: { cookie: string };
}

export async function startPairing(app: App): Promise<PendingScreen> {
  const res = await app.inject({ method: 'POST', url: '/api/devices/pairings' });
  expect(res.statusCode, res.body).toBe(201);
  const cookie = res.cookies.find((c) => c.name === 'comanda_pairing');
  return {
    userCode: res.json().userCode,
    pairingHeaders: { cookie: `comanda_pairing=${cookie?.value}` },
  };
}

export interface PairedDevice {
  deviceId: string;
  /** The screen's credential cookie. */
  headers: { cookie: string };
}

/** The full cycle: the screen asks for a code, the manager approves, the screen claims. */
export async function pairDevice(
  app: App,
  manager: LoggedIn,
  storeId: string,
  kind: DeviceKind,
  stationTypeIds?: string[],
): Promise<PairedDevice> {
  const screen = await startPairing(app);
  const approved = await app.inject({
    method: 'POST',
    url: `/api/stores/${storeId}/devices`,
    headers: manager.headers,
    payload: {
      userCode: screen.userCode,
      kind,
      name: `Ecrã ${kind}`,
      ...(stationTypeIds ? { stationTypeIds } : {}),
    },
  });
  expect(approved.statusCode, approved.body).toBe(201);
  const claimed = await app.inject({
    method: 'POST',
    url: '/api/devices/pairings/claim',
    headers: screen.pairingHeaders,
  });
  expect(claimed.statusCode, claimed.body).toBe(200);
  const cookie = claimed.cookies.find((c) => c.name === 'comanda_device');
  return { deviceId: approved.json().id, headers: { cookie: `comanda_device=${cookie?.value}` } };
}
