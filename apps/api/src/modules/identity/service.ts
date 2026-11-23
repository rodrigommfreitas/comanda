import type {
  LoginBody,
  Me,
  OrgMembership,
  RegisterBody,
  StoreMembership,
} from '@comanda/contract';
import { conflict, unauthorized } from '../../platform/errors.ts';
import {
  dummyPasswordHash,
  generateToken,
  hashPassword,
  hashToken,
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
  now: () => Date = () => new Date(),
) {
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
      if (previousToken) await sessions.deleteByTokenHash(hashToken(previousToken));
      return {
        me: await me(credentials.user.id),
        session: await issueSession(credentials.user.id, userAgent),
      };
    },

    async logout(token: string | undefined) {
      if (token) await sessions.deleteByTokenHash(hashToken(token));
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
