import type { PublicUser } from '@comanda/contract';
import { isDuplicateKeyError } from '../../platform/db/errors.ts';
import { PasswordResetModel, SessionModel, UserModel } from './model.ts';
import type {
  ActiveSession,
  PasswordResetRepository,
  SessionRepository,
  UserRepository,
} from './repository.ts';

type StoredUser = {
  _id: string;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: Date;
};

// Nunca inclui o passwordHash: mesmo que um handler devolvesse isto por engano,
// o esquema de resposta também o filtraria.
function toUser(doc: Omit<StoredUser, 'passwordHash'>): PublicUser {
  return { id: doc._id, email: doc.email, name: doc.name, createdAt: doc.createdAt.toISOString() };
}

const PUBLIC_FIELDS = { email: 1, name: 1, createdAt: 1 } as const;

export class MongoUserRepository implements UserRepository {
  async create(input: { email: string; name: string; passwordHash: string }) {
    try {
      const doc = await UserModel.create(input);
      return toUser(doc.toObject<StoredUser>());
    } catch (error) {
      if (isDuplicateKeyError(error)) return null;
      throw error;
    }
  }

  async findById(id: string) {
    const doc = await UserModel.findById(id, PUBLIC_FIELDS).lean<
      Omit<StoredUser, 'passwordHash'>
    >();
    return doc ? toUser(doc) : null;
  }

  async namesByIds(ids: string[]) {
    if (ids.length === 0) return new Map<string, string>();
    const docs = await UserModel.find({ _id: { $in: ids } }, { name: 1 }).lean<
      { _id: string; name: string }[]
    >();
    return new Map(docs.map((d) => [d._id, d.name]));
  }

  async cardsByIds(ids: string[]) {
    if (ids.length === 0) return new Map<string, { name: string; email: string }>();
    const docs = await UserModel.find({ _id: { $in: ids } }, { name: 1, email: 1 }).lean<
      { _id: string; name: string; email: string }[]
    >();
    return new Map(docs.map((d) => [d._id, { name: d.name, email: d.email }]));
  }

  async findCredentials(email: string) {
    const doc = await UserModel.findOne(
      { email },
      { ...PUBLIC_FIELDS, passwordHash: 1 },
    ).lean<StoredUser>();
    return doc ? { user: toUser(doc), passwordHash: doc.passwordHash } : null;
  }

  async findByEmail(email: string) {
    const doc = await UserModel.findOne({ email }, PUBLIC_FIELDS).lean<
      Omit<StoredUser, 'passwordHash'>
    >();
    return doc ? toUser(doc) : null;
  }

  async setPasswordHash(userId: string, passwordHash: string) {
    await UserModel.updateOne({ _id: userId }, { $set: { passwordHash } });
  }

  async passwordHashOf(userId: string) {
    const doc = await UserModel.findById(userId, { passwordHash: 1 }).lean<{
      passwordHash: string;
    }>();
    return doc?.passwordHash ?? null;
  }

  async delete(userId: string) {
    await UserModel.deleteOne({ _id: userId });
  }
}

type StoredSession = { _id: string; userId: string };

export class MongoSessionRepository implements SessionRepository {
  async create(input: {
    tokenHash: string;
    userId: string;
    userAgent: string | undefined;
    expiresAt: Date;
  }): Promise<ActiveSession> {
    const doc = await SessionModel.create(input);
    return { id: doc._id, userId: doc.userId };
  }

  async findActive(tokenHash: string, now: Date) {
    const doc = await SessionModel.findOne(
      { tokenHash, expiresAt: { $gt: now } },
      { userId: 1 },
    ).lean<StoredSession>();
    return doc ? { id: doc._id, userId: doc.userId } : null;
  }

  async deleteByTokenHash(tokenHash: string) {
    await SessionModel.deleteOne({ tokenHash });
  }

  async listActive(userId: string, now: Date) {
    // Servido pelo índice { userId }.
    const docs = await SessionModel.find(
      { userId, expiresAt: { $gt: now } },
      { createdAt: 1, userAgent: 1 },
    )
      .sort({ createdAt: -1 })
      .limit(100)
      .lean<{ _id: string; createdAt: Date; userAgent?: string }[]>();
    return docs.map((d) => ({ id: d._id, createdAt: d.createdAt, userAgent: d.userAgent }));
  }

  async deleteForUser(userId: string, sessionId: string) {
    const res = await SessionModel.deleteOne({ _id: sessionId, userId });
    return res.deletedCount === 1;
  }

  async deleteOthers(userId: string, keepSessionId: string) {
    const others = await SessionModel.find(
      { userId, _id: { $ne: keepSessionId } },
      { _id: 1 },
    ).lean<{ _id: string }[]>();
    const ids = others.map((d) => d._id);
    if (ids.length > 0) await SessionModel.deleteMany({ _id: { $in: ids }, userId });
    return ids;
  }

  async deleteAllForUser(userId: string) {
    const ids = (await SessionModel.find({ userId }, { _id: 1 }).lean<{ _id: string }[]>()).map(
      (d) => d._id,
    );
    if (ids.length > 0) await SessionModel.deleteMany({ _id: { $in: ids }, userId });
    return ids;
  }
}

export class MongoPasswordResetRepository implements PasswordResetRepository {
  async replace(input: { tokenHash: string; userId: string; expiresAt: Date }) {
    // Uma operação de cada vez: pode correr dentro de uma transação (ver CLAUDE.md).
    await PasswordResetModel.deleteMany({ userId: input.userId, usedAt: { $exists: false } });
    await PasswordResetModel.create([input]);
  }

  async consume(tokenHash: string, now: Date) {
    const doc = await PasswordResetModel.findOneAndUpdate(
      { tokenHash, usedAt: { $exists: false }, expiresAt: { $gt: now } },
      { $set: { usedAt: now } },
      { projection: { userId: 1 } },
    ).lean<{ userId: string }>();
    return doc?.userId ?? null;
  }

  async deleteForUser(userId: string) {
    await PasswordResetModel.deleteMany({ userId });
  }
}
