import { reportingRoutes } from './routes.ts';
import { createReportingService, type ReportingDeps } from './service.ts';

/**
 * Public API of the `reporting` module: store and chain reports. It has no collections
 * of its own: the facts come from `orders` and the stores from `tenancy`.
 */
export function createReportingModule(deps: ReportingDeps) {
  return { service: createReportingService(deps), routes: reportingRoutes };
}
export type ReportingModule = ReturnType<typeof createReportingModule>;
