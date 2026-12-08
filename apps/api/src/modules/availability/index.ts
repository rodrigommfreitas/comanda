import type { AuditRecorder } from '../../platform/audit.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import type { TenantContext } from '../../platform/tenancy-context.ts';
import { MongoAvailabilityRepository } from './repository.mongo.ts';
import { availabilityRoutes } from './routes.ts';
import { createAvailabilityService } from './service.ts';

/**
 * Public API of the `availability` module: per store, what is sold out (temporary) and what
 * the store does not serve (disabled, if the chain policy allows it).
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
