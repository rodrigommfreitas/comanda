import { MongoAuditRepository } from './repository.mongo.ts';
import { auditRoutes } from './routes.ts';
import { createAuditService } from './service.ts';

/**
 * Public API of the `audit` module. Other modules receive only `service.record` (an
 * `AuditRecorder`) and call it inside the sensitive action's transaction.
 */
export function createAuditModule(deps: {
  userNames(ids: string[]): Promise<Map<string, string>>;
}) {
  const service = createAuditService({ audit: new MongoAuditRepository(), ...deps });
  return { service, routes: auditRoutes };
}

export type AuditModule = ReturnType<typeof createAuditModule>;
