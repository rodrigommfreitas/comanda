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

/** The device with what only the server uses. */
export interface DeviceRecord extends Device {
  organizationId: string;
}

export interface DeviceRepository {
  /** 'duplicate' = the 6-digit code is already used by another waiting screen. */
  createPairing(input: {
    secretHash: string;
    userCodeHash: string;
    expiresAt: Date;
  }): Promise<PairingRecord | 'duplicate'>;
  /** Context exception: the code has no tenant until it is approved. */
  findPendingByUserCode(userCodeHash: string): Promise<PairingRecord | null>;
  /** Context exception: the screen only has its secret. */
  findBySecret(secretHash: string): Promise<PairingRecord | null>;
  /** Atomic transition pending → approved. null if another manager already approved it. */
  approvePairing(id: string, ctx: StoreContext, deviceId: string): Promise<boolean>;
  /** Atomic transition approved → claimed (single use). */
  claimPairing(id: string): Promise<boolean>;

  createDevice(
    ctx: StoreContext,
    input: { kind: DeviceKind; name: string; stationTypeIds: string[] },
  ): Promise<DeviceRecord>;
  setCredential(ctx: StoreContext, deviceId: string, credentialHash: string): Promise<boolean>;
  /** Context exception: the device port only has the credential. */
  findByCredential(credentialHash: string): Promise<DeviceRecord | null>;
  findById(ctx: StoreContext, deviceId: string): Promise<DeviceRecord | null>;
  list(ctx: StoreContext): Promise<DeviceRecord[]>;
  /** The revoked screen's name (for the audit log), or null if it did not exist or already was. */
  revoke(ctx: StoreContext, deviceId: string, at: Date): Promise<{ name: string } | null>;
  touch(deviceId: string, at: Date): Promise<void>;
}
