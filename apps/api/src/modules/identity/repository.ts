import type { PublicUser } from '@comanda/contract';

export interface UserRepository {
  /** Returns null if the email is already registered. */
  create(input: { email: string; name: string; passwordHash: string }): Promise<PublicUser | null>;
  findById(id: string): Promise<PublicUser | null>;
  /** The names of several people at once (e.g. the actors on an audit page). */
  namesByIds(ids: string[]): Promise<Map<string, string>>;
  /** Name and email of several people (a store team, whoever accepts an invite). */
  cardsByIds(ids: string[]): Promise<Map<string, { name: string; email: string }>>;
  /** The only method that returns the hash, and only for login to check it. */
  findCredentials(email: string): Promise<{ user: PublicUser; passwordHash: string } | null>;
  /** The person with this email (without the hash): for password reset. */
  findByEmail(email: string): Promise<PublicUser | null>;
  setPasswordHash(userId: string, passwordHash: string): Promise<void>;
  /** To confirm the password before deleting the account. */
  passwordHashOf(userId: string): Promise<string | null>;
  delete(userId: string): Promise<void>;
}

export interface ActiveSession {
  id: string;
  userId: string;
}

export interface SessionRepository {
  create(input: {
    tokenHash: string;
    userId: string;
    userAgent: string | undefined;
    expiresAt: Date;
  }): Promise<ActiveSession>;
  findActive(tokenHash: string, now: Date): Promise<ActiveSession | null>;
  deleteByTokenHash(tokenHash: string): Promise<void>;
  /** A person's active sessions, newest first. */
  listActive(
    userId: string,
    now: Date,
  ): Promise<{ id: string; createdAt: Date; userAgent: string | undefined }[]>;
  /** Ends a session of THIS person (the userId in the filter: never someone else's). */
  deleteForUser(userId: string, sessionId: string): Promise<boolean>;
  /** Ends every other session; returns the ids, to close their connections. */
  deleteOthers(userId: string, keepSessionId: string): Promise<string[]>;
  /** Ends ALL sessions (new password); returns the ids. */
  deleteAllForUser(userId: string): Promise<string[]>;
}

export interface PasswordResetRepository {
  /** Deletes this person's unused requests and creates a new one: only the latest link works. */
  replace(input: { tokenHash: string; userId: string; expiresAt: Date }): Promise<void>;
  /**
   * Spends the token: only if it exists, is unused and within the deadline (all in the
   * `findOneAndUpdate` filter, atomic: two clicks → only one wins). Returns the person, or null.
   */
  consume(tokenHash: string, now: Date): Promise<string | null>;
  deleteForUser(userId: string): Promise<void>;
}
