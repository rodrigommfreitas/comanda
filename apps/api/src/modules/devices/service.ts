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

/** Um código de 6 dígitos vale 10 minutos (plano, §3). */
export const PAIRING_TTL_MS = 10 * 60 * 1000;
/** O "visto pela última vez" grava-se no máximo uma vez por minuto (não a cada pedido). */
const TOUCH_EVERY_MS = 60 * 1000;

export interface DevicesDeps {
  devices: DeviceRepository;
  /** As posições da organização (módulo `catalog`), para validar um KDS de posição. */
  stationIds(ctx: StoreContext): Promise<string[]>;
  bus: EventBus;
  /** Emparelhar e revogar ecrãs ficam na auditoria. */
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
 * Emparelhar ecrãs (inspirado no Device Authorization Grant, RFC 8628):
 * o ecrã pede um código → o gerente aprova-o → o ecrã reclama a SUA credencial.
 * A credencial nunca passa pelo browser do gerente.
 */
export function createDevicesService(deps: DevicesDeps) {
  const { devices, bus } = deps;
  const now = deps.now ?? (() => new Date());
  const lastTouch = new Map<string, number>();

  return {
    /** O ecrã pede um código. O `secret` vai para o cookie do ecrã; o código, para o ecrã. */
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
        // Com 1 milhão de códigos, uma colisão com outro ecrã à espera é rara: tenta-se outro.
        if (pairing !== 'duplicate') {
          return { userCode, expiresAt: expiresAt.toISOString(), secret, pairingId: pairing.id };
        }
      }
      throw new Error('Não foi possível gerar um código livre');
    },

    /** O gerente aprova o código que vê no ecrã, e diz o que o ecrã vai ser. */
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

      // O dispositivo e a aprovação mudam juntos: nunca fica um sem o outro.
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

      // O ecrã está à escuta: agora pode reclamar a credencial.
      const approved: PairingApprovedEvent = { type: 'pairing.approved', payload: {} };
      await bus.publish(`pairing:${pairing.id}`, approved);
      return toDevice(device);
    },

    /** O ecrã reclama a credencial (uma só vez), com o segredo do seu cookie. */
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
      if (!device) throw new Error('Dispositivo sem credencial');
      return { credential, device: toSelf(device) };
    },

    /** Para o canal SSE do ecrã à espera: o id do emparelhamento do seu cookie. */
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

    /** Revogar: a credencial deixa de valer, e as ligações abertas fecham-se já. */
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
