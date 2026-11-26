import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  ApiError,
  OrgParams,
  OrgReportQuery,
  ReportSummary,
  StoreParams,
  StoreReportQuery,
} from '@comanda/contract';
import { accessOf, type Guards } from '../../platform/identity/index.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import type { ReportingService } from './service.ts';

const security = [{ sessionCookie: [] }];
const errors = {
  400: ApiError,
  401: ApiError,
  403: ApiError,
  404: ApiError,
  422: ApiError,
} as const;

export function reportingRoutes(
  service: ReportingService,
  guards: Guards,
): FastifyPluginAsyncTypebox {
  const tags = ['relatórios'];
  return async (app) => {
    app.get(
      '/stores/:sid/reports/summary',
      {
        preHandler: guards.requirePermission('report:store', { store: 'sid' }),
        schema: {
          tags,
          security,
          summary: 'Vendas, canais, horas, dias, produtos e tempos de uma loja',
          params: StoreParams,
          querystring: StoreReportQuery,
          response: { 200: ReportSummary, ...errors },
        },
      },
      async (request) => {
        const { tenant } = accessOf(request);
        const ctx: StoreContext = {
          organizationId: tenant.organizationId,
          storeId: request.params.sid,
        };
        return service.storeReport(ctx, request.query);
      },
    );

    app.get(
      '/orgs/:oid/reports/summary',
      {
        preHandler: guards.requirePermission('report:org', { org: 'oid' }),
        schema: {
          tags,
          security,
          summary: 'O mesmo para a cadeia (todas as lojas, ou uma com ?store=)',
          params: OrgParams,
          querystring: OrgReportQuery,
          response: { 200: ReportSummary, ...errors },
        },
      },
      async (request) => service.organizationReport(accessOf(request).tenant, request.query),
    );
  };
}
