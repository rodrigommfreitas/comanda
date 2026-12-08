import { randomInt } from 'node:crypto';
import type {
  ApprovePairing,
  Device,
  DeviceSelf,
  PairingApprovedEvent,
  PairingStarted,
} from '@comanda/contract';
import type { AuditContext, AuditRecorder } from '../../platform/audit.ts';
import { inTransaction } from '../../platform/db/mongo.ts';
import { conflict, gone, notFound, unprocessable } from '../../platform/errors.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import {
  generateToken,
  hashToken,
  principalRevoked,
  PRINCIPALS_CHANNEL,
  type DevicePrincipal,
} from '../../platform/identity/index.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import type { DeviceRecord, DeviceRepository } from './repository.ts';

/** A 6-digit code is valid for 10 minutes (plan, §3). */
export const PAIRING_TTL_MS = 10 * 60 * 1000;
/** "Last seen" is written at most once a minute (not on every request). */
const TOUCH_EVERY_MS = 60 * 1000;

export interface DevicesDeps {
  devices: DeviceRepository;
  /** The organization stations (`catalog` module), to validate a station KDS. */
  stationIds(ctx: StoreContext): Promise<string[]>;
  bus: EventBus;
  /** Pairing and revoking screens are audited. */
  audit: AuditRecorder;
  now?: () => Date;
}

function toSelf(device: DeviceRecord): DeviceSelf {
  return {
    id: device.id,
    storeId: device.storeId,
    kind: device.kind,
    name: device.name,
    stationTypeIds: device.stationTypeIds,
  };
}

function toDevice({ organizationId: _o, ...device }: DeviceRecord): Device {
  return device;
}

/**
 * Pairing screens (inspired by the Device Authorization Grant, RFC 8628):
 * the screen asks for a code → the manager approves it → the screen claims ITS credential.
 * The credential never goes through the manager's browser.
 */
export function createDevicesService(deps: DevicesDeps) {
  const { devices, bus } = deps;
  const now = deps.now ?? (() => new Date());
  const lastTouch = new Map<string, number>();

  return {
    /** The screen asks for a code. The `secret` goes into the screen cookie; the code, onto the screen. */
    async startPairing(): Promise<PairingStarted & { secret: string; pairingId: string }> {
      const expiresAt = new Date(now().getTime() + PAIRING_TTL_MS);
      for (let attempt = 0; attempt < 5; attempt++) {
        const secret = generateToken();
        const userCode = String(randomInt(0, 1_000_000)).padStart(6, '0');
        const pairing = await devices.createPairing({
          secretHash: hashToken(secret),
          userCodeHash: hashToken(userCode),
          expiresAt,
        });
        // With 1 million codes, a collision with another waiting screen is rare: try another.
        if (pairing !== 'duplicate') {
          return { userCode, expiresAt: expiresAt.toISOString(), secret, pairingId: pairing.id };
        }
      }
      throw new Error('Could not generate a free code');
    },

    /** The manager approves the code shown on the screen, and says what the screen will be. */
    async approve(ctx: StoreContext, input: ApprovePairing, who: AuditContext): Promise<Device> {
      const stations = input.stationTypeIds ?? [];
      if (input.kind === 'kds_station') {
        const known = new Set(await deps.stationIds(ctx));
        if (stations.length === 0 || stations.some((id) => !known.has(id))) {
          throw unprocessable('Um KDS de posição precisa de posições desta organização', [
            {
              field: 'body/stationTypeIds',
              rule: 'exists',
              message: 'Escolha uma ou mais posições',
            },
          ]);
        }
      } else if (stations.length > 0) {
        throw unprocessable('Só um KDS de posição tem posições', [
          { field: 'body/stationTypeIds', rule: 'forbidden', message: 'Não se aplica a este tipo' },
        ]);
      }

      const pairing = await devices.findPendingByUserCode(hashToken(input.userCode));
      if (!pairing) throw notFound('Código inválido ou já usado');
      if (pairing.expiresAt <= now()) throw gone('O código expirou: peça um novo no ecrã');

      // The device and the approval change together: never one without the other.
      const device = await inTransaction(async () => {
        const created = await devices.createDevice(ctx, {
          kind: input.kind,
          name: input.name.trim(),
          stationTypeIds: stations,
        });
        if (!(await devices.approvePairing(pairing.id, ctx, created.id))) {
          throw conflict('Este código acabou de ser aprovado noutro lado');
        }
        await deps.audit(ctx, who, {
          action: 'device.approve',
          target: { type: 'device', id: created.id, label: created.name },
          after: { kind: created.kind, stationTypeIds: created.stationTypeIds },
        });
        return created;
      });

      // The screen is listening: it can now claim the credential.
      const approved: PairingApprovedEvent = { type: 'pairing.approved', payload: {} };
      await bus.publish(`pairing:${pairing.id}`, approved);
      return toDevice(device);
    },

    /** The screen claims the credential (once), with the secret from its cookie. */
    async claim(secret: string | undefined): Promise<{ credential: string; device: DeviceSelf }> {
      const pairing = secret ? await devices.findBySecret(hashToken(secret)) : null;
      if (!pairing) throw notFound('Emparelhamento desconhecido: peça um novo código');
      if (pairing.status === 'pending') throw conflict('O código ainda não foi aprovado');
      if (
        pairing.status === 'claimed' ||
        !pairing.deviceId ||
        !pairing.storeId ||
        !pairing.organizationId
      ) {
        throw gone('Este emparelhamento já foi usado');
      }
      const ctx = { organizationId: pairing.organizationId, storeId: pairing.storeId };
      const deviceId = pairing.deviceId;
      const credential = generateToken();
      await inTransaction(async () => {
        if (!(await devices.claimPairing(pairing.id)))
          throw gone('Este emparelhamento já foi usado');
        if (!(await devices.setCredential(ctx, deviceId, hashToken(credential)))) {
          throw gone('Este dispositivo foi revogado');
        }
      });
      const device = await devices.findByCredential(hashToken(credential));
      if (!device) throw new Error('Device without a credential');
      return { credential, device: toSelf(device) };
    },

    /** For the waiting screen's SSE channel: the pairing id from its cookie. */
    async pairingIdFor(secret: string | undefined): Promise<string | null> {
      const pairing = secret ? await devices.findBySecret(hashToken(secret)) : null;
      return pairing && pairing.status !== 'claimed' ? pairing.id : null;
    },

    /** A porta do dispositivo: cookie → hash → dispositivo → Principal. */
    async principalFromCredential(credential: string | undefined): Promise<DevicePrincipal | null> {
      if (!credential) return null;
      const device = await devices.findByCredential(hashToken(credential));
      if (!device) return null;
      const at = now().getTime();
      if (at - (lastTouch.get(device.id) ?? 0) > TOUCH_EVERY_MS) {
        lastTouch.set(device.id, at);
        void devices.touch(device.id, new Date(at));
      }
      return {
        kind: 'device',
        deviceId: device.id,
        organizationId: device.organizationId,
        storeId: device.storeId,
        deviceKind: device.kind,
        stationTypeIds: device.stationTypeIds,
      };
    },

    async self(principal: DevicePrincipal): Promise<DeviceSelf> {
      const device = await devices.findById(
        { organizationId: principal.organizationId, storeId: principal.storeId },
        principal.deviceId,
      );
      if (!device) throw notFound();
      return toSelf(device);
    },

    async list(ctx: StoreContext): Promise<Device[]> {
      return (await devices.list(ctx)).map(toDevice);
    },

    /** Revoking: the credential stops working, and open connections close at once. */
    async revoke(ctx: StoreContext, deviceId: string, who: AuditContext): Promise<void> {
      await inTransaction(async () => {
        const revoked = await devices.revoke(ctx, deviceId, now());
        if (!revoked) throw notFound();
        await deps.audit(ctx, who, {
          action: 'device.revoke',
          target: { type: 'device', id: deviceId, label: revoked.name },
        });
      });
      await bus.publish(PRINCIPALS_CHANNEL, principalRevoked(`device:${deviceId}`));
    },
  };
}

export type DevicesService = ReturnType<typeof createDevicesService>;
