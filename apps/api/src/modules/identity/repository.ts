import type { PublicUser } from '@comanda/contract';

export interface UserRepository {
  /** Devolve null se o email já estiver registado. */
  create(input: { email: string; name: string; passwordHash: string }): Promise<PublicUser | null>;
  findById(id: string): Promise<PublicUser | null>;
  /** Os nomes de várias pessoas de uma vez (ex.: os atores de uma página de auditoria). */
  namesByIds(ids: string[]): Promise<Map<string, string>>;
  /** Nome e email de várias pessoas (a equipa de uma loja, quem aceita um convite). */
  cardsByIds(ids: string[]): Promise<Map<string, { name: string; email: string }>>;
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
  /** As sessões ativas de uma pessoa, a mais recente primeiro. */
  listActive(
    userId: string,
    now: Date,
  ): Promise<{ id: string; createdAt: Date; userAgent: string | undefined }[]>;
  /** Termina uma sessão DESTA pessoa (o userId no filtro: nunca a de outra). */
  deleteForUser(userId: string, sessionId: string): Promise<boolean>;
  /** Termina todas as outras sessões; devolve os ids, para fechar as suas ligações. */
  deleteOthers(userId: string, keepSessionId: string): Promise<string[]>;
}
