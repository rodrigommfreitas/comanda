import type { EventBus } from '../../platform/eventbus/index.ts';
import type { ObjectStorage } from '../../platform/storage/index.ts';
import {
  MongoCatalogRepository,
  MongoMenuVersionRepository,
  MongoProductRepository,
} from './repository.mongo.ts';
import { catalogRoutes } from './routes.ts';
import { createCatalogService, type CatalogDeps, type StoreDirectory } from './service.ts';

/**
 * API pública do módulo `catalog`: categorias, posições, tabelas de preços, produtos
 * (rascunho), versões do menu e o menu público de cada loja.
 */
export function createCatalogModule(deps: {
  stores: StoreDirectory;
  bus: EventBus;
  storage: ObjectStorage;
  availability: CatalogDeps['availability'];
  audit: CatalogDeps['audit'];
}) {
  const service = createCatalogService({
    catalogs: new MongoCatalogRepository(),
    products: new MongoProductRepository(),
    versions: new MongoMenuVersionRepository(),
    stores: deps.stores,
    availability: deps.availability,
    bus: deps.bus,
    storage: deps.storage,
    audit: deps.audit,
  });
  return { service, routes: catalogRoutes };
}

export type CatalogModule = ReturnType<typeof createCatalogModule>;
export type { CatalogService, PricedMenu, PricedProduct } from './service.ts';
