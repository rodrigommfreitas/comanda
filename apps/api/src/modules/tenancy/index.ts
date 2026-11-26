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
 * API pública do módulo `tenancy`: organizações, lojas, membros, convites e resolução de
 * acesso. É a única coisa que os outros módulos podem importar daqui.
 *
 * `users` e `audit` vêm de módulos criados DEPOIS deste (o `identity` depende do
 * `tenancy`): são funções, chamadas só quando chega um pedido.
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
