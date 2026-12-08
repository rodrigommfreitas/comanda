import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  ApiError,
  CreateOrganization,
  CreateStore,
  OrgParams,
  Organization,
  Store,
  StoreList,
  StoreParams,
  UpdateOrganization,
  UpdateStore,
} from '@comanda/contract';
import { auditContextOf } from '../../platform/audit.ts';
import { accessOf, userIdOf, type Guards } from '../../platform/identity/index.ts';
import type { TenancyService } from './service.ts';

const security = [{ sessionCookie: [] }];
const tags = ['organizações e lojas'];

/** Transport only: validates (through the schema), applies the guard and calls the service. */
export function tenancyRoutes(service: TenancyService, guards: Guards): FastifyPluginAsyncTypebox {
  return async (app) => {
    app.post(
      '/orgs',
      {
        preHandler: guards.requireUser,
        schema: {
          tags,
          security,
          summary: 'Creates an organization; the creator becomes the owner',
          body: CreateOrganization,
          response: {
            201: Organization,
            400: ApiError,
            401: ApiError,
            403: ApiError,
            409: ApiError,
          },
        },
      },
      async (request, reply) => {
        const org = await service.createOrganization(userIdOf(request), request.body);
        return reply.code(201).send(org);
      },
    );

    app.get(
      '/orgs/:oid',
      {
        preHandler: guards.requireAccess({ org: 'oid' }),
        schema: {
          tags,
          security,
          params: OrgParams,
          response: { 200: Organization, 400: ApiError, 401: ApiError, 404: ApiError },
        },
      },
      async (request) => service.getOrganization(accessOf(request).tenant),
    );

    app.patch(
      '/orgs/:oid',
      {
        preHandler: guards.requirePermission('org:settings', { org: 'oid' }),
        schema: {
          tags,
          security,
          summary: 'Changes the name or the store policy (the slug does not change)',
          params: OrgParams,
          body: UpdateOrganization,
          response: {
            200: Organization,
            400: ApiError,
            401: ApiError,
            403: ApiError,
            404: ApiError,
          },
        },
      },
      async (request) =>
        service.updateOrganization(accessOf(request).tenant, auditContextOf(request), request.body),
    );

    app.post(
      '/orgs/:oid/stores',
      {
        preHandler: guards.requirePermission('store:create', { org: 'oid' }),
        schema: {
          tags,
          security,
          summary: 'Creates a store in the organization',
          params: OrgParams,
          body: CreateStore,
          response: {
            201: Store,
            400: ApiError,
            401: ApiError,
            403: ApiError,
            404: ApiError,
            409: ApiError,
            422: ApiError,
          },
        },
      },
      async (request, reply) => {
        const store = await service.createStore(accessOf(request).tenant, request.body);
        return reply.code(201).send(store);
      },
    );

    app.get(
      '/orgs/:oid/stores',
      {
        preHandler: guards.requireAccess({ org: 'oid' }),
        schema: {
          tags,
          security,
          summary: 'The organization stores the requester has access to',
          params: OrgParams,
          response: { 200: StoreList, 400: ApiError, 401: ApiError, 404: ApiError },
        },
      },
      async (request) => ({
        items: await service.listStores(accessOf(request), userIdOf(request)),
      }),
    );

    app.get(
      '/stores/:sid',
      {
        preHandler: guards.requireAccess({ store: 'sid' }),
        schema: {
          tags,
          security,
          params: StoreParams,
          response: { 200: Store, 400: ApiError, 401: ApiError, 404: ApiError },
        },
      },
      async (request) => service.getStore(storeContext(request)),
    );

    app.patch(
      '/stores/:sid',
      {
        preHandler: guards.requirePermission('store:settings', { store: 'sid' }),
        schema: {
          tags,
          security,
          summary: 'Changes the name, time zone or order number prefix (the slug does not change)',
          params: StoreParams,
          body: UpdateStore,
          response: {
            200: Store,
            400: ApiError,
            401: ApiError,
            403: ApiError,
            404: ApiError,
            422: ApiError,
          },
        },
      },
      async (request) => service.updateStore(storeContext(request), request.body),
    );
  };
}

/** `/stores/:sid` routes always have `storeId` in the context (the guard is a store guard). */
function storeContext(request: Parameters<typeof accessOf>[0]) {
  const { tenant } = accessOf(request);
  const { storeId } = tenant;
  if (storeId === undefined) throw new Error('Store guard without storeId');
  return { organizationId: tenant.organizationId, storeId };
}
