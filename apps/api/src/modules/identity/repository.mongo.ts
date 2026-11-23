import type { PublicUser } from '@comanda/contract';
import { isDuplicateKeyError } from '../../platform/db/errors.ts';
import { SessionModel, UserModel } from './model.ts';
import type { ActiveSession, SessionRepository, UserRepository } from './repository.ts';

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

  async findCredentials(email: string) {
    const doc = await UserModel.findOne(
      { email },
      { ...PUBLIC_FIELDS, passwordHash: 1 },
    ).lean<StoredUser>();
    return doc ? { user: toUser(doc), passwordHash: doc.passwordHash } : null;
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
}
