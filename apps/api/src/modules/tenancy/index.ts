import { MongoOrganizationRepository, MongoStoreRepository } from './repository.mongo.ts';
import { tenancyRoutes } from './routes.ts';
import { createTenancyService, type TenancyService } from './service.ts';

/**
 * API pública do módulo `tenancy`: organizações, lojas, membros e resolução de acesso.
 * É a única coisa que os outros módulos podem importar daqui.
 */
export function createTenancyModule() {
  const service = createTenancyService(
    new MongoOrganizationRepository(),
    new MongoStoreRepository(),
  );
  return { service, routes: tenancyRoutes };
}

export type TenancyModule = ReturnType<typeof createTenancyModule>;
export type { TenancyService };
