import type {
  LoginBody,
  Me,
  OrgMembership,
  RegisterBody,
  SessionInfo,
  StoreMembership,
} from '@comanda/contract';
import { conflict, notFound, unauthorized } from '../../platform/errors.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import {
  dummyPasswordHash,
  generateToken,
  hashPassword,
  hashToken,
  principalRevoked,
  PRINCIPALS_CHANNEL,
  sessionKey,
  verifyPassword,
  type Principal,
} from '../../platform/identity/index.ts';
import type { SessionRepository, UserRepository } from './repository.ts';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** O que o `identity` precisa de saber do `tenancy`, sem depender dele diretamente. */
export interface MembershipSource {
  memberships(
    userId: string,
  ): Promise<{ organizations: OrgMembership[]; stores: StoreMembership[] }>;
}

/** Uma sessão acabada de criar: o token em claro vai para o cookie e não volta a existir. */
export interface IssuedSession {
  token: string;
  expiresAt: Date;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function createIdentityService(
  users: UserRepository,
  sessions: SessionRepository,
  memberships: MembershipSource,
  bus: EventBus,
  now: () => Date = () => new Date(),
) {
  /** Uma sessão terminada fecha também as ligações em tempo real abertas com ela. */
  async function closeConnections(sessionIds: string[]) {
    for (const id of sessionIds) {
      await bus.publish(PRINCIPALS_CHANNEL, principalRevoked(sessionKey(id)));
    }
  }

  /** Apaga a sessão deste token (se existir) e fecha as suas ligações. */
  async function endByToken(token: string | undefined) {
    if (!token) return;
    const session = await sessions.findActive(hashToken(token), now());
    await sessions.deleteByTokenHash(hashToken(token));
    if (session) await closeConnections([session.id]);
  }

  async function issueSession(
    userId: string,
    userAgent: string | undefined,
  ): Promise<IssuedSession> {
    const token = generateToken();
    const expiresAt = new Date(now().getTime() + SESSION_TTL_MS);
    await sessions.create({ tokenHash: hashToken(token), userId, userAgent, expiresAt });
    return { token, expiresAt };
  }

  async function me(userId: string): Promise<Me> {
    const [user, roles] = await Promise.all([
      users.findById(userId),
      memberships.memberships(userId),
    ]);
    if (!user) throw unauthorized();
    return { user, ...roles };
  }

  return {
    me,

    /** Regista e já abre a sessão: o cliente online continua o pedido sem novo login. */
    async register(input: RegisterBody, userAgent: string | undefined) {
      const user = await users.create({
        email: normalizeEmail(input.email),
        name: input.name.trim(),
        passwordHash: await hashPassword(input.password),
      });
      if (!user) throw conflict('Este email já está registado');
      return { me: await me(user.id), session: await issueSession(user.id, userAgent) };
    },

    /**
     * Uma só mensagem para email desconhecido e palavra-passe errada, e o mesmo trabalho
     * (scrypt contra um hash fictício) nos dois casos: não se revela que emails existem.
     */
    async login(
      input: LoginBody,
      userAgent: string | undefined,
      previousToken: string | undefined,
    ) {
      const credentials = await users.findCredentials(normalizeEmail(input.email));
      const ok = await verifyPassword(
        input.password,
        credentials?.passwordHash ?? (await dummyPasswordHash()),
      );
      if (!credentials || !ok) throw unauthorized('Email ou palavra-passe incorretos');

      // Contra a fixação de sessão: uma sessão anterior neste browser é apagada e o login
      // emite SEMPRE um token novo, gerado pelo servidor.
      await endByToken(previousToken);
      return {
        me: await me(credentials.user.id),
        session: await issueSession(credentials.user.id, userAgent),
      };
    },

    async logout(token: string | undefined) {
      await endByToken(token);
    },

    /**
     * Ao aceitar um convite os papéis mudam: emite-se um token NOVO e apaga-se o antigo,
     * como no login (contra a fixação de sessão, plano §10).
     */
    async renewSession(
      previousToken: string | undefined,
      userId: string,
      userAgent: string | undefined,
    ) {
      await endByToken(previousToken);
      return { me: await me(userId), session: await issueSession(userId, userAgent) };
    },

    // ------------------------------------------------------------ gestão de sessões

    async sessions(userId: string, currentSessionId: string): Promise<SessionInfo[]> {
      return (await sessions.listActive(userId, now())).map((s) => ({
        id: s.id,
        createdAt: s.createdAt.toISOString(),
        ...(s.userAgent ? { userAgent: s.userAgent } : {}),
        current: s.id === currentSessionId,
      }));
    },

    /** Termina uma das MINHAS sessões (a de outra pessoa → 404, como se não existisse). */
    async endSession(userId: string, sessionId: string): Promise<void> {
      if (!(await sessions.deleteForUser(userId, sessionId))) throw notFound();
      await closeConnections([sessionId]);
    },

    /** "Terminar sessão em todos os outros dispositivos": fica só a deste browser. */
    async endOtherSessions(userId: string, currentSessionId: string): Promise<number> {
      const ended = await sessions.deleteOthers(userId, currentSessionId);
      await closeConnections(ended);
      return ended.length;
    },

    /** Para a equipa e os convites: nome e email de cada pessoa. */
    async userCards(ids: string[]) {
      return users.cardsByIds(ids);
    },

    /** Para a auditoria: o nome de cada pessoa (só nomes, nunca emails). */
    async userNames(ids: string[]): Promise<Map<string, string>> {
      return users.namesByIds(ids);
    },

    /** A porta da sessão de pessoa: cookie → hash → sessão ativa → Principal. */
    async principalFromToken(token: string | undefined): Promise<Principal | null> {
      if (!token) return null;
      const session = await sessions.findActive(hashToken(token), now());
      return session ? { kind: 'user', userId: session.userId, sessionId: session.id } : null;
    },
  };
}

export type IdentityService = ReturnType<typeof createIdentityService>;
