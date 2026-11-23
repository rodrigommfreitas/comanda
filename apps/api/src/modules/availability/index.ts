import type { EventBus } from '../../platform/eventbus/index.ts';
import { MongoAvailabilityRepository } from './repository.mongo.ts';
import { availabilityRoutes } from './routes.ts';
import { createAvailabilityService } from './service.ts';

/** API pública do módulo `availability`: esgotar e repor produtos por loja. */
export function createAvailabilityModule(deps: {
  bus: EventBus;
  isOnMenu(storeId: string, productId: string): Promise<boolean>;
}) {
  const service = createAvailabilityService({
    availability: new MongoAvailabilityRepository(),
    ...deps,
  });
  return { service, routes: availabilityRoutes };
}

export type AvailabilityModule = ReturnType<typeof createAvailabilityModule>;
export type { AvailabilitySnapshot } from './repository.ts';
