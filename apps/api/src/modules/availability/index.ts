import type { AuditRecorder } from '../../platform/audit.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import type { TenantContext } from '../../platform/tenancy-context.ts';
import { MongoAvailabilityRepository } from './repository.mongo.ts';
import { availabilityRoutes } from './routes.ts';
import { createAvailabilityService } from './service.ts';

/**
 * API pública do módulo `availability`: por loja, o que está esgotado (temporário) e o que
 * a loja não serve (desativado, se a política da cadeia deixar).
 */
export function createAvailabilityModule(deps: {
  bus: EventBus;
  menuProducts(storeId: string): Promise<ReadonlyMap<string, string> | null>;
  managersCanDisableProducts(ctx: TenantContext): Promise<boolean>;
  audit: AuditRecorder;
}) {
  const service = createAvailabilityService({
    availability: new MongoAvailabilityRepository(),
    ...deps,
  });
  return { service, routes: availabilityRoutes };
}

export type AvailabilityModule = ReturnType<typeof createAvailabilityModule>;
export type { AvailabilitySnapshot } from './repository.ts';
