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
  /** A pessoa com este email (sem o hash): para a recuperação da palavra-passe. */
  findByEmail(email: string): Promise<PublicUser | null>;
  setPasswordHash(userId: string, passwordHash: string): Promise<void>;
  /** Para confirmar a palavra-passe antes de apagar a conta. */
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
  /** As sessões ativas de uma pessoa, a mais recente primeiro. */
  listActive(
    userId: string,
    now: Date,
  ): Promise<{ id: string; createdAt: Date; userAgent: string | undefined }[]>;
  /** Termina uma sessão DESTA pessoa (o userId no filtro: nunca a de outra). */
  deleteForUser(userId: string, sessionId: string): Promise<boolean>;
  /** Termina todas as outras sessões; devolve os ids, para fechar as suas ligações. */
  deleteOthers(userId: string, keepSessionId: string): Promise<string[]>;
  /** Termina TODAS as sessões (nova palavra-passe); devolve os ids. */
  deleteAllForUser(userId: string): Promise<string[]>;
}

export interface PasswordResetRepository {
  /** Apaga os pedidos por usar desta pessoa e cria um novo: só o último link vale. */
  replace(input: { tokenHash: string; userId: string; expiresAt: Date }): Promise<void>;
  /**
   * Gasta o token: só se existir, estiver por usar e dentro do prazo (tudo no filtro do
   * `findOneAndUpdate`, atómico: dois cliques → só um ganha). Devolve a pessoa, ou null.
   */
  consume(tokenHash: string, now: Date): Promise<string | null>;
  deleteForUser(userId: string): Promise<void>;
}
