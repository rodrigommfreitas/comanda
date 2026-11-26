import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Me } from '@comanda/contract';
import type { EventBus } from '../../platform/eventbus/index.ts';
import type { Door } from '../../platform/identity/index.ts';
import type { Mailer } from '../../platform/mail/index.ts';
import { createAccountDeletion, type AccountData } from './delete-account.ts';
import { createPasswordReset } from './password-reset.ts';
import {
  MongoPasswordResetRepository,
  MongoSessionRepository,
  MongoUserRepository,
} from './repository.mongo.ts';
import { identityRoutes, SESSION_COOKIE, setSessionCookie } from './routes.ts';
import { createIdentityService, type MembershipSource } from './service.ts';

/** API pública do módulo `identity`: contas, sessões e a porta da sessão de pessoa. */
export function createIdentityModule(deps: {
  memberships: MembershipSource;
  bus: EventBus;
  mailer: Mailer;
  publicUrl: string;
  log: (message: string, data: object) => void;
  /** O que os outros módulos guardam sobre a pessoa (para apagar a conta). */
  accountData: AccountData;
}) {
  const users = new MongoUserRepository();
  const sessions = new MongoSessionRepository();
  const service = createIdentityService(users, sessions, deps.memberships, deps.bus);
  const resets = new MongoPasswordResetRepository();
  const deleteAccount = createAccountDeletion({
    users,
    sessions,
    resets,
    data: deps.accountData,
    bus: deps.bus,
  });
  const passwordReset = createPasswordReset({
    users,
    sessions,
    resets,
    mailer: deps.mailer,
    bus: deps.bus,
    publicUrl: deps.publicUrl,
    log: deps.log,
  });
  const sessionDoor: Door = (request: FastifyRequest) =>
    service.principalFromToken(request.cookies[SESSION_COOKIE]);

  /** Depois de aceitar um convite: sessão nova no cookie, e o `me` com os papéis novos. */
  async function renewSession(
    request: FastifyRequest,
    reply: FastifyReply,
    userId: string,
    secureCookies: boolean,
  ): Promise<Me> {
    const { me, session } = await service.renewSession(
      request.cookies[SESSION_COOKIE],
      userId,
      request.headers['user-agent'],
    );
    setSessionCookie(reply, session, secureCookies);
    return me;
  }

  return {
    service,
    passwordReset,
    deleteAccount,
    sessionDoor,
    renewSession,
    routes: identityRoutes,
  };
}

export type IdentityModule = ReturnType<typeof createIdentityModule>;
export { SESSION_COOKIE };
