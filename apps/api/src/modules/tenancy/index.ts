import type { AuditRecorder } from '../../platform/audit.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import {
  MongoInviteRepository,
  MongoOrganizationRepository,
  MongoStoreRepository,
} from './repository.mongo.ts';
import { tenancyRoutes } from './routes.ts';
import { createTenancyService, type TenancyService } from './service.ts';
import { createTeamService, type UserCard } from './team.ts';
import { teamRoutes } from './team-routes.ts';

/**
 * Public API of the `tenancy` module: organizations, stores, members, invites and access
 * resolution. It is the only thing other modules may import from here.
 *
 * `users` and `audit` come from modules created AFTER this one (`identity` depends on
 * `tenancy`): they are functions, called only when a request arrives.
 */
export function createTenancyModule(deps: {
  users(ids: string[]): Promise<Map<string, UserCard>>;
  audit: AuditRecorder;
  bus: EventBus;
}) {
  const orgs = new MongoOrganizationRepository();
  const stores = new MongoStoreRepository();
  const service = createTenancyService(orgs, stores, deps.audit);
  const team = createTeamService({
    orgs,
    stores,
    invites: new MongoInviteRepository(),
    users: deps.users,
    audit: deps.audit,
    bus: deps.bus,
  });
  return { service, team, routes: tenancyRoutes, teamRoutes };
}

export type TenancyModule = ReturnType<typeof createTenancyModule>;
export type { TenancyService };
export type { TeamService, UserCard } from './team.ts';
