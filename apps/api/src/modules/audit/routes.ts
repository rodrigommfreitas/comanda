import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { ApiError, AuditPage, OrgParams, PageQuery, StoreParams } from '@comanda/contract';
import { accessOf, type Guards } from '../../platform/identity/index.ts';
import type { AuditService } from './service.ts';

const tags = ['auditoria'];
const security = [{ sessionCookie: [] }];
const errors = { 400: ApiError, 401: ApiError, 403: ApiError, 404: ApiError } as const;

export function auditRoutes(service: AuditService, guards: Guards): FastifyPluginAsyncTypebox {
  return async (app) => {
    app.get(
      '/orgs/:oid/audit',
      {
        preHandler: guards.requirePermission('audit:org', { org: 'oid' }),
        schema: {
          tags,
          security,
          summary: 'A auditoria da organização e de todas as suas lojas (por cursor)',
          params: OrgParams,
          querystring: PageQuery,
          response: { 200: AuditPage, ...errors },
        },
      },
      async (request) =>
        service.page(
          { organizationId: accessOf(request).tenant.organizationId },
          request.query.cursor,
          request.query.limit,
        ),
    );

    app.get(
      '/stores/:sid/audit',
      {
        preHandler: guards.requirePermission('audit:store', { store: 'sid' }),
        schema: {
          tags,
          security,
          summary: 'A auditoria de uma loja (por cursor)',
          params: StoreParams,
          querystring: PageQuery,
          response: { 200: AuditPage, ...errors },
        },
      },
      async (request) =>
        service.page(
          {
            organizationId: accessOf(request).tenant.organizationId,
            storeId: request.params.sid,
          },
          request.query.cursor,
          request.query.limit,
        ),
    );
  };
}
