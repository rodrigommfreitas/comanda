import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import {
  ApiError,
  AssignPriceList,
  Category,
  CategoryList,
  CategoryParams,
  CreateCategory,
  MenuParams,
  MenuVersionList,
  MenuVersionSummary,
  OrgParams,
  PriceList,
  PriceListInput,
  PriceListList,
  PriceListParams,
  Product,
  ProductInput,
  ProductList,
  ProductParams,
  ProductPrices,
  StationType,
  StationTypeInput,
  StationTypeList,
  StationTypeParams,
  Store,
  StoreMenu,
  StoreParams,
  UpdateCategory,
} from '@comanda/contract';
import { notFound } from '../../platform/errors.ts';
import { auditContextOf } from '../../platform/audit.ts';
import { accessOf, userIdOf, type Guards } from '../../platform/identity/index.ts';
import type { CatalogService } from './service.ts';

const security = [{ sessionCookie: [] }];
const NoContent = Type.Null();
// Respostas de erro comuns a todas as rotas protegidas de uma organização.
const guarded = { 400: ApiError, 401: ApiError, 403: ApiError, 404: ApiError } as const;

/** Só transporte: o esquema valida, a guarda autoriza, o serviço decide. */
export function catalogRoutes(service: CatalogService, guards: Guards): FastifyPluginAsyncTypebox {
  const org = { org: 'oid' } as const;
  const tenant = (request: Parameters<typeof accessOf>[0]) => accessOf(request).tenant;

  return async (app) => {
    // ------------------------------------------------------------ categorias
    const categoryTags = ['catálogo'];
    app.get(
      '/orgs/:oid/categories',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: categoryTags,
          security,
          params: OrgParams,
          response: { 200: CategoryList, ...guarded },
        },
      },
      async (request) => ({ items: await service.listCategories(tenant(request)) }),
    );

    app.post(
      '/orgs/:oid/categories',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: categoryTags,
          security,
          params: OrgParams,
          body: CreateCategory,
          response: { 201: Category, ...guarded },
        },
      },
      async (request, reply) =>
        reply.code(201).send(await service.createCategory(tenant(request), request.body)),
    );

    app.patch(
      '/orgs/:oid/categories/:cid',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: categoryTags,
          security,
          params: CategoryParams,
          body: UpdateCategory,
          response: { 200: Category, ...guarded },
        },
      },
      async (request) => service.updateCategory(tenant(request), request.params.cid, request.body),
    );

    app.delete(
      '/orgs/:oid/categories/:cid',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: categoryTags,
          security,
          params: CategoryParams,
          summary: 'Só se não tiver produtos ativos',
          response: { 204: NoContent, ...guarded, 409: ApiError },
        },
      },
      async (request, reply) => {
        await service.deleteCategory(tenant(request), request.params.cid);
        return reply.code(204).send(null);
      },
    );

    // ------------------------------------------------------------ posições da cozinha
    const stationTags = ['catálogo'];
    app.get(
      '/orgs/:oid/station-types',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: stationTags,
          security,
          params: OrgParams,
          response: { 200: StationTypeList, ...guarded },
        },
      },
      async (request) => ({ items: await service.listStationTypes(tenant(request)) }),
    );

    app.post(
      '/orgs/:oid/station-types',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: stationTags,
          security,
          params: OrgParams,
          body: StationTypeInput,
          response: { 201: StationType, ...guarded },
        },
      },
      async (request, reply) =>
        reply.code(201).send(await service.createStationType(tenant(request), request.body.name)),
    );

    app.patch(
      '/orgs/:oid/station-types/:id',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: stationTags,
          security,
          params: StationTypeParams,
          body: StationTypeInput,
          response: { 200: StationType, ...guarded },
        },
      },
      async (request) =>
        service.renameStationType(tenant(request), request.params.id, request.body.name),
    );

    app.delete(
      '/orgs/:oid/station-types/:id',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: stationTags,
          security,
          params: StationTypeParams,
          summary: 'Só se não tiver produtos ativos',
          response: { 204: NoContent, ...guarded, 409: ApiError },
        },
      },
      async (request, reply) => {
        await service.deleteStationType(tenant(request), request.params.id);
        return reply.code(204).send(null);
      },
    );

    app.get(
      '/stores/:sid/stations',
      {
        // Para o KDS escolher a sua posição: só os nomes, para quem trabalha na cozinha.
        preHandler: guards.requirePermission('ticket:advance', { store: 'sid' }),
        schema: {
          tags: stationTags,
          security,
          params: StoreParams,
          summary: 'As posições da cozinha, para o KDS da loja',
          response: { 200: StationTypeList, ...guarded },
        },
      },
      async (request) => ({ items: await service.listStationTypes(tenant(request)) }),
    );

    // ------------------------------------------------------------ tabelas de preços (price:edit)
    const priceTags = ['preços'];
    app.get(
      '/orgs/:oid/price-lists',
      {
        preHandler: guards.requirePermission('price:edit', org),
        schema: {
          tags: priceTags,
          security,
          params: OrgParams,
          response: { 200: PriceListList, ...guarded },
        },
      },
      async (request) => ({ items: await service.listPriceLists(tenant(request)) }),
    );

    app.post(
      '/orgs/:oid/price-lists',
      {
        preHandler: guards.requirePermission('price:edit', org),
        schema: {
          tags: priceTags,
          security,
          params: OrgParams,
          body: PriceListInput,
          response: { 201: PriceList, ...guarded },
        },
      },
      async (request, reply) =>
        reply.code(201).send(await service.createPriceList(tenant(request), request.body.name)),
    );

    app.patch(
      '/orgs/:oid/price-lists/:id',
      {
        preHandler: guards.requirePermission('price:edit', org),
        schema: {
          tags: priceTags,
          security,
          params: PriceListParams,
          body: PriceListInput,
          response: { 200: PriceList, ...guarded },
        },
      },
      async (request) =>
        service.renamePriceList(tenant(request), request.params.id, request.body.name),
    );

    app.put(
      '/stores/:sid/price-list',
      {
        // Só a sede: o gerente de loja não tem `price:edit` (ADR 0005).
        preHandler: guards.requirePermission('price:edit', { store: 'sid' }),
        schema: {
          tags: priceTags,
          security,
          params: StoreParams,
          body: AssignPriceList,
          summary: 'Atribui uma tabela de preços à loja',
          response: { 200: Store, ...guarded, 422: ApiError },
        },
      },
      async (request) => {
        const { tenant: ctx } = accessOf(request);
        return service.assignPriceList(
          { organizationId: ctx.organizationId, storeId: request.params.sid },
          request.body.priceListId,
          auditContextOf(request),
        );
      },
    );

    // ------------------------------------------------------------ produtos (rascunho)
    const productTags = ['catálogo'];
    app.get(
      '/orgs/:oid/products',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: productTags,
          security,
          params: OrgParams,
          summary: 'Produtos ativos do rascunho',
          response: { 200: ProductList, ...guarded },
        },
      },
      async (request) => ({ items: await service.listProducts(tenant(request)) }),
    );

    app.post(
      '/orgs/:oid/products',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: productTags,
          security,
          params: OrgParams,
          body: ProductInput,
          summary: 'Cria um produto (sem preços: ver PUT …/prices)',
          response: { 201: Product, ...guarded, 422: ApiError },
        },
      },
      async (request, reply) =>
        reply.code(201).send(await service.createProduct(tenant(request), request.body)),
    );

    app.get(
      '/orgs/:oid/products/:pid',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: productTags,
          security,
          params: ProductParams,
          response: { 200: Product, ...guarded },
        },
      },
      async (request) => service.getProduct(tenant(request), request.params.pid),
    );

    app.put(
      '/orgs/:oid/products/:pid',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: productTags,
          security,
          params: ProductParams,
          body: ProductInput,
          summary: 'Substitui o produto; os preços mantêm-se',
          response: { 200: Product, ...guarded, 422: ApiError },
        },
      },
      async (request) => service.replaceProduct(tenant(request), request.params.pid, request.body),
    );

    app.delete(
      '/orgs/:oid/products/:pid',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: productTags,
          security,
          params: ProductParams,
          summary: 'Arquiva (as versões já publicadas não mudam)',
          response: { 204: NoContent, ...guarded },
        },
      },
      async (request, reply) => {
        await service.archiveProduct(tenant(request), request.params.pid);
        return reply.code(204).send(null);
      },
    );

    app.put(
      '/orgs/:oid/products/:pid/prices',
      {
        preHandler: guards.requirePermission('price:edit', org),
        schema: {
          tags: priceTags,
          security,
          params: ProductParams,
          body: ProductPrices,
          summary: 'Substitui os preços do produto e das opções, por tabela',
          response: { 200: Product, ...guarded, 422: ApiError },
        },
      },
      async (request) =>
        service.setProductPrices(
          tenant(request),
          request.params.pid,
          request.body,
          auditContextOf(request),
        ),
    );

    // ------------------------------------------------------------ versões do menu
    const versionTags = ['versões do menu'];
    app.get(
      '/orgs/:oid/menu-versions',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: versionTags,
          security,
          params: OrgParams,
          summary: 'As 50 versões mais recentes',
          response: { 200: MenuVersionList, ...guarded },
        },
      },
      async (request) => ({ items: await service.listVersions(tenant(request)) }),
    );

    app.post(
      '/orgs/:oid/menu-versions',
      {
        preHandler: guards.requirePermission('menu:publish', org),
        schema: {
          tags: versionTags,
          security,
          params: OrgParams,
          summary: 'Publica o rascunho como versão imutável, com efeito imediato',
          response: { 201: MenuVersionSummary, ...guarded, 422: ApiError },
        },
      },
      async (request, reply) =>
        reply
          .code(201)
          .send(await service.publish(tenant(request), userIdOf(request), auditContextOf(request))),
    );

    // ------------------------------------------------------------ menu público
    app.get(
      '/stores/:sid/menu',
      {
        schema: {
          tags: ['menu público'],
          summary: 'O mesmo menu, pelo id da loja (quiosque, caixa, KDS), com ETag e 304',
          params: StoreParams,
          response: { 200: StoreMenu, 304: NoContent, 400: ApiError, 404: ApiError },
        },
      },
      async (request, reply) => {
        const result = await service.storeMenuById(request.params.sid);
        if (!result) throw notFound('Esta loja não existe ou ainda não tem menu');
        reply.header('etag', result.etag).header('cache-control', 'public, no-cache');
        if (request.headers['if-none-match'] === result.etag) return reply.code(304).send(null);
        return result.menu;
      },
    );

    app.get(
      '/menus/:orgSlug/:storeSlug',
      {
        schema: {
          tags: ['menu público'],
          summary: 'Menu ativo da loja, com os preços da sua tabela (ETag e 304)',
          params: MenuParams,
          response: { 200: StoreMenu, 304: NoContent, 400: ApiError, 404: ApiError },
        },
      },
      async (request, reply) => {
        const result = await service.storeMenu(request.params.orgSlug, request.params.storeSlug);
        if (!result) throw notFound('Esta loja não existe ou ainda não tem menu');
        // `no-cache` = guardar, mas confirmar sempre com o ETag (a resposta 304 não traz corpo).
        reply.header('etag', result.etag).header('cache-control', 'public, no-cache');
        if (request.headers['if-none-match'] === result.etag) return reply.code(304).send(null);
        return result.menu;
      },
    );
  };
}
