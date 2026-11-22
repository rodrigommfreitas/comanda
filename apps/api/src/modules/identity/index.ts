import type { FastifyRequest } from 'fastify';
import type { Door } from '../../platform/identity/index.ts';
import { MongoSessionRepository, MongoUserRepository } from './repository.mongo.ts';
import { identityRoutes, SESSION_COOKIE } from './routes.ts';
import { createIdentityService, type MembershipSource } from './service.ts';

/** API pública do módulo `identity`: contas, sessões e a porta da sessão de pessoa. */
export function createIdentityModule(deps: { memberships: MembershipSource }) {
  const service = createIdentityService(
    new MongoUserRepository(),
    new MongoSessionRepository(),
    deps.memberships,
  );
  const sessionDoor: Door = (request: FastifyRequest) =>
    service.principalFromToken(request.cookies[SESSION_COOKIE]);
  return { service, sessionDoor, routes: identityRoutes };
}

export type IdentityModule = ReturnType<typeof createIdentityModule>;
export { SESSION_COOKIE };
