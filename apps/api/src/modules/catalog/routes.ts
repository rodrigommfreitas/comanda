import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import {
  ApiError,
  AssignPriceList,
  Category,
  CategoryList,
  CategoryParams,
  CreateCategory,
  IMAGE_UPLOAD_MAX_BYTES,
  IMAGE_UPLOAD_TYPES,
  IMAGE_WIDTHS,
  ImageParams,
  MenuDiff,
  MenuDiffQuery,
  MenuParams,
  MenuPreview,
  MenuPreviewQuery,
  MenuVersionList,
  MenuVersionParams,
  MenuVersionSummary,
  PublishMenu,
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
import { notFound, unsupportedMediaType } from '../../platform/errors.ts';
import { auditContextOf } from '../../platform/audit.ts';
import { accessOf, userIdOf, type Guards } from '../../platform/identity/index.ts';
import type { CatalogService } from './service.ts';

const security = [{ sessionCookie: [] }];
const NoContent = Type.Null();
/** A response that is not JSON (the image bytes): Fastify does not serialize Buffers. */
const Binary = Type.Unsafe<Buffer>({ type: 'string', format: 'binary' });
/** One year: images never change at the same address (a new one has a new id). */
const IMMUTABLE = 'public, max-age=31536000, immutable';
// Error responses shared by every protected organization route.
const guarded = { 400: ApiError, 401: ApiError, 403: ApiError, 404: ApiError } as const;

/** Transport only: the schema validates, the guard authorizes, the service decides. */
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
          summary: 'Only if it has no active products',
          response: { 204: NoContent, ...guarded, 409: ApiError },
        },
      },
      async (request, reply) => {
        await service.deleteCategory(tenant(request), request.params.cid);
        return reply.code(204).send(null);
      },
    );

    // ------------------------------------------------------------ kitchen stations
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
          summary: 'Only if it has no active products',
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
        // For the KDS to pick its station: names only, for kitchen staff.
        preHandler: guards.requirePermission('ticket:advance', { store: 'sid' }),
        schema: {
          tags: stationTags,
          security,
          params: StoreParams,
          summary: 'The kitchen stations, for the store KDS',
          response: { 200: StationTypeList, ...guarded },
        },
      },
      async (request) => ({ items: await service.listStationTypes(tenant(request)) }),
    );

    // ------------------------------------------------------------ price lists (price:edit)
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
        // Headquarters only: the store manager lacks `price:edit` (ADR 0005).
        preHandler: guards.requirePermission('price:edit', { store: 'sid' }),
        schema: {
          tags: priceTags,
          security,
          params: StoreParams,
          body: AssignPriceList,
          summary: 'Assigns a price list to the store',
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
          summary: 'Creates a product (without prices: see PUT …/prices)',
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
          summary: 'Replaces the product; prices are kept',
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
          summary: 'Archives it (already published versions do not change)',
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
          summary: 'Replaces the product and option prices, per price list',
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

    // ------------------------------------------------------------ product images
    // The body is the raw image (`Content-Type: image/jpeg`…), not multipart: there is only
    // one file and no other field. The raw parser and the size limit stay only in this
    // encapsulated scope; the rest of the API keeps accepting only small JSON.
    // Typed as a TypeBox plugin: a loose `async (upload) => …` lost the params types.
    const uploadRoutes: FastifyPluginAsyncTypebox = async (upload) => {
      upload.addContentTypeParser(
        [...IMAGE_UPLOAD_TYPES],
        { parseAs: 'buffer', bodyLimit: IMAGE_UPLOAD_MAX_BYTES },
        (_request, body, done) => done(null, body),
      );
      upload.put(
        '/orgs/:oid/products/:pid/image',
        {
          preHandler: guards.requirePermission('catalog:edit', org),
          bodyLimit: IMAGE_UPLOAD_MAX_BYTES,
          schema: {
            tags: productTags,
            security,
            params: ProductParams,
            consumes: [...IMAGE_UPLOAD_TYPES],
            summary: 'Sets or replaces the image (JPEG, PNG or WebP up to 5 MB, as the raw body)',
            description:
              'Guardada em WebP 4:3 em três larguras, sem metadados. Chega às lojas ao publicar.',
            response: { 200: Product, ...guarded, 413: ApiError, 415: ApiError },
          },
        },
        async (request) => {
          // A JSON body (the default parser) also arrives here: it is not an image.
          if (!Buffer.isBuffer(request.body)) throw unsupportedMediaType('Envie a imagem em bruto');
          return service.setProductImage(
            tenant(request),
            request.params.pid,
            request.body,
            auditContextOf(request),
          );
        },
      );
    };
    await app.register(uploadRoutes);

    app.delete(
      '/orgs/:oid/products/:pid/image',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: productTags,
          security,
          params: ProductParams,
          summary: 'Removes the image from the draft (published versions keep theirs)',
          response: { 200: Product, ...guarded },
        },
      },
      async (request) =>
        service.removeProductImage(tenant(request), request.params.pid, auditContextOf(request)),
    );

    app.get(
      '/images/:imageId/:file',
      {
        schema: {
          tags: ['menu público'],
          summary: 'One width of an image (WebP), cached for a year',
          produces: ['image/webp', 'application/json'],
          params: ImageParams,
          response: {
            200: Binary,
            400: ApiError,
            404: ApiError,
          },
        },
      },
      async (request, reply) => {
        const width = IMAGE_WIDTHS.find((w) => request.params.file === `${w}.webp`);
        const image = width ? await service.image(request.params.imageId, width) : null;
        if (!image) throw notFound('Imagem não encontrada');
        return reply
          .header('content-type', image.contentType)
          .header('cache-control', IMMUTABLE)
          .header('x-content-type-options', 'nosniff')
          .send(image.body);
      },
    );

    // ------------------------------------------------------------ menu versions
    const versionTags = ['versões do menu'];
    app.get(
      '/orgs/:oid/menu-versions',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: versionTags,
          security,
          params: OrgParams,
          summary: 'The 50 most recent versions',
          response: { 200: MenuVersionList, ...guarded },
        },
      },
      async (request) => ({ items: await service.listVersions(tenant(request)) }),
    );

    app.post(
      '/orgs/:oid/menu-versions',
      {
        // The body is optional ("publish now"), but Fastify validates it even when absent
        // (`undefined` is not an object): without a body, it counts as `{}`.
        preValidation: async (request) => {
          request.body ??= {};
        },
        preHandler: guards.requirePermission('menu:publish', org),
        schema: {
          tags: versionTags,
          security,
          params: OrgParams,
          body: PublishMenu,
          summary: 'Publishes the draft as an immutable version: now, or scheduled (effectiveFrom)',
          response: { 201: MenuVersionSummary, ...guarded, 422: ApiError },
        },
      },
      async (request, reply) =>
        reply
          .code(201)
          .send(
            await service.publish(
              tenant(request),
              userIdOf(request),
              auditContextOf(request),
              request.body,
            ),
          ),
    );

    app.post(
      '/orgs/:oid/menu-versions/:vid/cancel',
      {
        preHandler: guards.requirePermission('menu:publish', org),
        schema: {
          tags: versionTags,
          security,
          params: MenuVersionParams,
          summary: 'Cancels a scheduled version (before its time; afterwards, 409)',
          response: { 200: MenuVersionSummary, ...guarded, 409: ApiError },
        },
      },
      async (request) =>
        service.cancelVersion(tenant(request), request.params.vid, auditContextOf(request)),
    );

    app.post(
      '/orgs/:oid/menu-versions/:vid/restore',
      {
        preHandler: guards.requirePermission('menu:publish', org),
        schema: {
          tags: versionTags,
          security,
          params: MenuVersionParams,
          summary: 'Restores a version that was once active (publishes a copy, active now)',
          response: { 201: MenuVersionSummary, ...guarded, 409: ApiError },
        },
      },
      async (request, reply) =>
        reply
          .code(201)
          .send(
            await service.restoreVersion(
              tenant(request),
              request.params.vid,
              userIdOf(request),
              auditContextOf(request),
            ),
          ),
    );

    app.get(
      '/orgs/:oid/menu-diff',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: versionTags,
          security,
          params: OrgParams,
          querystring: MenuDiffQuery,
          summary:
            'O que muda entre duas fotografias (por omissão: da versão em vigor ao rascunho)',
          response: { 200: MenuDiff, ...guarded },
        },
      },
      async (request) => service.diff(tenant(request), request.query),
    );

    app.get(
      '/orgs/:oid/menu-preview',
      {
        preHandler: guards.requirePermission('catalog:edit', org),
        schema: {
          tags: versionTags,
          security,
          params: OrgParams,
          querystring: MenuPreviewQuery,
          summary: 'The menu "as the customer sees it" in a store, from the draft or a version',
          response: { 200: MenuPreview, ...guarded, 422: ApiError },
        },
      },
      async (request) =>
        service.preview(tenant(request), request.query.store, request.query.version ?? 'draft'),
    );

    // ------------------------------------------------------------ public menu
    app.get(
      '/stores/:sid/menu',
      {
        schema: {
          tags: ['menu público'],
          summary: 'The same menu, by store id (kiosk, counter, KDS), with ETag and 304',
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
          summary: "The store's active menu, with its price list prices (ETag and 304)",
          params: MenuParams,
          response: { 200: StoreMenu, 304: NoContent, 400: ApiError, 404: ApiError },
        },
      },
      async (request, reply) => {
        const result = await service.storeMenu(request.params.orgSlug, request.params.storeSlug);
        if (!result) throw notFound('Esta loja não existe ou ainda não tem menu');
        // `no-cache` = store, but always revalidate with the ETag (the 304 response has no body).
        reply.header('etag', result.etag).header('cache-control', 'public, no-cache');
        if (request.headers['if-none-match'] === result.etag) return reply.code(304).send(null);
        return result.menu;
      },
    );
  };
}
