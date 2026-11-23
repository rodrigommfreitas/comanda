import type { Device, DeviceKind } from '@comanda/contract';
import type { StoreContext } from '../../platform/tenancy-context.ts';

export interface PairingRecord {
  id: string;
  status: 'pending' | 'approved' | 'claimed';
  expiresAt: Date;
  organizationId: string | undefined;
  storeId: string | undefined;
  deviceId: string | undefined;
}

/** O dispositivo com o que só o servidor usa. */
export interface DeviceRecord extends Device {
  organizationId: string;
}

export interface DeviceRepository {
  /** 'duplicate' = o código de 6 dígitos já está em uso noutro ecrã à espera. */
  createPairing(input: {
    secretHash: string;
    userCodeHash: string;
    expiresAt: Date;
  }): Promise<PairingRecord | 'duplicate'>;
  /** Exceção ao contexto: o código não tem inquilino até ser aprovado. */
  findPendingByUserCode(userCodeHash: string): Promise<PairingRecord | null>;
  /** Exceção ao contexto: o ecrã só tem o seu segredo. */
  findBySecret(secretHash: string): Promise<PairingRecord | null>;
  /** Transição atómica pending → approved. null se outro gerente já o aprovou. */
  approvePairing(id: string, ctx: StoreContext, deviceId: string): Promise<boolean>;
  /** Transição atómica approved → claimed (uso único). */
  claimPairing(id: string): Promise<boolean>;

  createDevice(
    ctx: StoreContext,
    input: { kind: DeviceKind; name: string; stationTypeIds: string[] },
  ): Promise<DeviceRecord>;
  setCredential(ctx: StoreContext, deviceId: string, credentialHash: string): Promise<boolean>;
  /** Exceção ao contexto: a porta do dispositivo só tem a credencial. */
  findByCredential(credentialHash: string): Promise<DeviceRecord | null>;
  findById(ctx: StoreContext, deviceId: string): Promise<DeviceRecord | null>;
  list(ctx: StoreContext): Promise<DeviceRecord[]>;
  /** O nome do ecrã revogado (para a auditoria), ou null se não existia ou já estava. */
  revoke(ctx: StoreContext, deviceId: string, at: Date): Promise<{ name: string } | null>;
  touch(deviceId: string, at: Date): Promise<void>;
}
