import { reportingRoutes } from './routes.ts';
import { createReportingService, type ReportingDeps } from './service.ts';

/**
 * API pública do módulo `reporting`: relatórios da loja e da cadeia. Não tem coleções
 * próprias: os factos vêm do `orders` e as lojas do `tenancy`.
 */
export function createReportingModule(deps: ReportingDeps) {
  return { service: createReportingService(deps), routes: reportingRoutes };
}
export type ReportingModule = ReturnType<typeof createReportingModule>;
