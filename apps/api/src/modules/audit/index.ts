import { MongoAuditRepository } from './repository.mongo.ts';
import { auditRoutes } from './routes.ts';
import { createAuditService } from './service.ts';

/**
 * API pública do módulo `audit`. Os outros módulos recebem só `service.record` (um
 * `AuditRecorder`) e chamam-no dentro da transação da ação sensível.
 */
export function createAuditModule(deps: {
  userNames(ids: string[]): Promise<Map<string, string>>;
}) {
  const service = createAuditService({ audit: new MongoAuditRepository(), ...deps });
  return { service, routes: auditRoutes };
}

export type AuditModule = ReturnType<typeof createAuditModule>;
