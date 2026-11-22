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
  UpdateStore,
} from '@comanda/contract';
import { accessOf, principalOf, type Guards } from '../../platform/identity/index.ts';
import type { TenancyService } from './service.ts';

const security = [{ sessionCookie: [] }];
const tags = ['organizações e lojas'];

/** Só transporte: valida (pelo esquema), aplica a guarda e chama o serviço. */
export function tenancyRoutes(service: TenancyService, guards: Guards): FastifyPluginAsyncTypebox {
  return async (app) => {
    app.post(
      '/orgs',
      {
        preHandler: guards.requireAuth,
        schema: {
          tags,
          security,
          summary: 'Cria uma organização; quem a cria fica dono',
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
        const org = await service.createOrganization(principalOf(request).userId, request.body);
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

    app.post(
      '/orgs/:oid/stores',
      {
        preHandler: guards.requirePermission('store:create', { org: 'oid' }),
        schema: {
          tags,
          security,
          summary: 'Cria uma loja na organização',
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
          summary: 'As lojas da organização a que quem pede tem acesso',
          params: OrgParams,
          response: { 200: StoreList, 400: ApiError, 401: ApiError, 404: ApiError },
        },
      },
      async (request) => ({
        items: await service.listStores(accessOf(request), principalOf(request).userId),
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
          summary: 'Altera nome, fuso ou prefixo dos números (o slug não muda)',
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

/** As rotas `/stores/:sid` têm sempre `storeId` no contexto (a guarda é de loja). */
function storeContext(request: Parameters<typeof accessOf>[0]) {
  const { tenant } = accessOf(request);
  const { storeId } = tenant;
  if (storeId === undefined) throw new Error('Guarda de loja sem storeId');
  return { organizationId: tenant.organizationId, storeId };
}
