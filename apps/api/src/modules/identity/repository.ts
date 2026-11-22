import type { PublicUser } from '@comanda/contract';

export interface UserRepository {
  /** Devolve null se o email já estiver registado. */
  create(input: { email: string; name: string; passwordHash: string }): Promise<PublicUser | null>;
  findById(id: string): Promise<PublicUser | null>;
  /** O único método que devolve o hash, e só para o login o verificar. */
  findCredentials(email: string): Promise<{ user: PublicUser; passwordHash: string } | null>;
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
}
