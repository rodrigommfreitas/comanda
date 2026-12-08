import type { DeviceKind } from '@comanda/contract';
import { isDuplicateKeyError } from '../../platform/db/errors.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import { DeviceModel, PairingModel } from './model.ts';
import type { DeviceRecord, DeviceRepository, PairingRecord } from './repository.ts';

type StoredPairing = {
  _id: string;
  status: PairingRecord['status'];
  expiresAt: Date;
  organizationId?: string;
  storeId?: string;
  deviceId?: string;
};

type StoredDevice = {
  _id: string;
  organizationId: string;
  storeId: string;
  kind: DeviceKind;
  name: string;
  stationTypeIds: string[];
  credentialHash?: string;
  lastSeenAt?: Date;
  createdAt: Date;
};

const toPairing = (doc: StoredPairing): PairingRecord => ({
  id: doc._id,
  status: doc.status,
  expiresAt: doc.expiresAt,
  organizationId: doc.organizationId,
  storeId: doc.storeId,
  deviceId: doc.deviceId,
});

function toDevice(doc: StoredDevice): DeviceRecord {
  return {
    id: doc._id,
    organizationId: doc.organizationId,
    storeId: doc.storeId,
    kind: doc.kind,
    name: doc.name,
    stationTypeIds: doc.stationTypeIds,
    claimed: doc.credentialHash !== undefined,
    ...(doc.lastSeenAt ? { lastSeenAt: doc.lastSeenAt.toISOString() } : {}),
    createdAt: doc.createdAt.toISOString(),
  };
}

export class MongoDeviceRepository implements DeviceRepository {
  async createPairing(input: { secretHash: string; userCodeHash: string; expiresAt: Date }) {
    try {
      const doc = await PairingModel.create({ ...input, status: 'pending' });
      return toPairing(doc.toObject<StoredPairing>());
    } catch (error) {
      if (isDuplicateKeyError(error)) return 'duplicate';
      throw error;
    }
  }

  async findPendingByUserCode(userCodeHash: string) {
    const doc = await PairingModel.findOne({
      userCodeHash,
      status: 'pending',
    }).lean<StoredPairing>();
    return doc ? toPairing(doc) : null;
  }

  async findBySecret(secretHash: string) {
    const doc = await PairingModel.findOne({ secretHash }).lean<StoredPairing>();
    return doc ? toPairing(doc) : null;
  }

  async approvePairing(id: string, ctx: StoreContext, deviceId: string) {
    const res = await PairingModel.updateOne(
      { _id: id, status: 'pending' },
      {
        $set: {
          status: 'approved',
          organizationId: ctx.organizationId,
          storeId: ctx.storeId,
          deviceId,
        },
      },
    );
    return res.modifiedCount === 1;
  }

  async claimPairing(id: string) {
    const res = await PairingModel.updateOne(
      { _id: id, status: 'approved' },
      { $set: { status: 'claimed' } },
    );
    return res.modifiedCount === 1;
  }

  async createDevice(
    ctx: StoreContext,
    input: { kind: DeviceKind; name: string; stationTypeIds: string[] },
  ) {
    // With an array, to use the transaction session (AsyncLocalStorage).
    const [doc] = await DeviceModel.create([
      { ...input, organizationId: ctx.organizationId, storeId: ctx.storeId },
    ]);
    if (!doc) throw new Error('Device not created');
    return toDevice(doc.toObject<StoredDevice>());
  }

  async setCredential(ctx: StoreContext, deviceId: string, credentialHash: string) {
    const res = await DeviceModel.updateOne(
      {
        _id: deviceId,
        storeId: ctx.storeId,
        organizationId: ctx.organizationId,
        revokedAt: { $exists: false },
      },
      { $set: { credentialHash } },
    );
    return res.modifiedCount === 1;
  }

  async findByCredential(credentialHash: string) {
    const doc = await DeviceModel.findOne({ credentialHash }).lean<StoredDevice>();
    return doc ? toDevice(doc) : null;
  }

  async findById(ctx: StoreContext, deviceId: string) {
    const doc = await DeviceModel.findOne({
      _id: deviceId,
      storeId: ctx.storeId,
      organizationId: ctx.organizationId,
    }).lean<StoredDevice>();
    return doc ? toDevice(doc) : null;
  }

  async list(ctx: StoreContext) {
    const docs = await DeviceModel.find({
      storeId: ctx.storeId,
      organizationId: ctx.organizationId,
      revokedAt: { $exists: false },
    })
      .sort({ createdAt: -1 })
      .lean<StoredDevice[]>();
    return docs.map(toDevice);
  }

  async revoke(ctx: StoreContext, deviceId: string, at: Date) {
    // Deleting the credential: this screen's next request no longer has a principal.
    const doc = await DeviceModel.findOneAndUpdate(
      {
        _id: deviceId,
        storeId: ctx.storeId,
        organizationId: ctx.organizationId,
        revokedAt: { $exists: false },
      },
      { $set: { revokedAt: at }, $unset: { credentialHash: 1 } },
      { projection: { name: 1 } },
    ).lean<{ name: string }>();
    return doc ? { name: doc.name } : null;
  }

  async touch(deviceId: string, at: Date) {
    await DeviceModel.updateOne({ _id: deviceId }, { $set: { lastSeenAt: at } });
  }
}
