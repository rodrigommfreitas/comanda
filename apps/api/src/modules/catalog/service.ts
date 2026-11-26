import { randomUUID } from 'node:crypto';
import type {
  CreateCategory,
  ErrorDetail,
  MenuDiff,
  MenuDiffQuery,
  MenuPreview,
  MenuPublishedEvent,
  MenuVersionSummary,
  OptionGroup,
  PriceEntry,
  Product,
  ProductInput,
  ProductPrices,
  PublishMenu,
  Store,
  StoreMenu,
  UpdateCategory,
} from '@comanda/contract';
import { IMAGE_WIDTHS, type ImageWidth } from '@comanda/contract';
import type { ObjectStorage, StoredObject } from '../../platform/storage/index.ts';
import { systemAuditContext, type AuditContext, type AuditRecorder } from '../../platform/audit.ts';
import { inTransaction } from '../../platform/db/mongo.ts';
import { conflict, notFound, unprocessable, unsupportedMediaType } from '../../platform/errors.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import type { StoreContext, TenantContext } from '../../platform/tenancy-context.ts';
import type {
  CatalogData,
  CatalogRepository,
  MenuSnapshot,
  MenuVersionRecord,
  MenuVersionRepository,
  ProductData,
  ProductRepository,
} from './repository.ts';
import { diffSnapshots, EMPTY_SNAPSHOT, type LabeledSnapshot } from './diff.ts';
import { imageKey, toWebpVariants, UnsupportedImageError } from './images.ts';

/** Agendar até um ano à frente (mais do que isso é quase de certeza um engano na data). */
const MAX_SCHEDULE_MS = 366 * 24 * 60 * 60 * 1000;
/** Quantas organizações o worker trata numa passagem (a seguinte continua). */
const MAX_ACTIVATIONS_PER_RUN = 100;

/** O estado de uma versão, visto da versão em vigor da organização. */
function summaryOf(record: MenuVersionRecord, activeId: string | undefined): MenuVersionSummary {
  const status = record.cancelledAt
    ? 'cancelled'
    : record.id === activeId
      ? 'active'
      : record.pending
        ? 'scheduled'
        : 'past';
  return {
    id: record.id,
    effectiveFrom: record.effectiveFrom,
    publishedBy: record.publishedBy,
    productCount: record.productCount,
    active: status === 'active',
    status,
    ...(record.restoredFrom ? { restoredFrom: record.restoredFrom } : {}),
    ...(record.cancelledAt ? { cancelledAt: record.cancelledAt } : {}),
  };
}

/** O que o `catalog` precisa do `tenancy`, sem conhecer a sua coleção. */
export interface StoreDirectory {
  getStore(ctx: StoreContext): Promise<Store>;
  setStorePriceList(ctx: StoreContext, priceListId: string): Promise<void>;
  findPublicStore(
    orgSlug: string,
    storeSlug: string,
  ): Promise<{
    organization: { id: string; name: string; slug: string; currency: string };
    store: Store;
  } | null>;
  storeIdsOf(ctx: TenantContext): Promise<string[]>;
  findPublicStoreById(storeId: string): Promise<{
    organization: { id: string; name: string; slug: string; currency: string };
    store: Store;
  } | null>;
}

/** Um produto pronto a ser pedido: só o preço desta loja, e o que a cozinha precisa. */
export interface PricedProduct {
  id: string;
  name: string;
  priceCents: number;
  productionMode: Product['productionMode'];
  stationTypeId: string | undefined;
  /** Esgotado nesta loja agora: um pedido com ele é recusado (422). */
  soldOut: boolean;
  /** A loja serve-o? Desativado, não aparece no menu, e um pedido com ele é recusado (422). */
  enabled: boolean;
  groups: {
    id: string;
    name: string;
    minSelect: number;
    maxSelect: number;
    options: { id: string; name: string; priceCents: number }[];
  }[];
}

/** O menu ativo de uma loja, na forma que o módulo `orders` usa para calcular preços. */
export interface PricedMenu {
  organizationId: string;
  store: Store;
  currency: string;
  versionId: string;
  products: ReadonlyMap<string, PricedProduct>;
}

export interface CatalogDeps {
  catalogs: CatalogRepository;
  products: ProductRepository;
  versions: MenuVersionRepository;
  stores: StoreDirectory;
  /**
   * O que está esgotado e o que a loja não serve (módulo `availability`), e a versão para
   * o ETag.
   */
  availability(ctx: StoreContext): Promise<{
    soldOut: ReadonlySet<string>;
    disabled: ReadonlySet<string>;
    version: number;
  }>;
  bus: EventBus;
  /** Onde ficam as fotos (S3 ou memória). */
  storage: ObjectStorage;
  /** Preços e versões do menu são ações sensíveis: ficam na auditoria (módulo `audit`). */
  audit: AuditRecorder;
  now?: () => Date;
}

/** Mensagens para regras que o JSON Schema não consegue exprimir (relações entre campos). */
function rule(field: string, ruleName: string, message: string): ErrorDetail {
  return { field, rule: ruleName, message };
}

export function createCatalogService(deps: CatalogDeps) {
  const { catalogs, products, versions, stores, bus } = deps;
  const now = deps.now ?? (() => new Date());

  // ---------------------------------------------------------------- validação de produtos

  /** Regras de um produto que dependem do catálogo da organização (→ 422). */
  function validateProduct(input: ProductInput, catalog: CatalogData): ErrorDetail[] {
    const problems: ErrorDetail[] = [];
    if (!catalog.categories.some((c) => c.id === input.categoryId)) {
      problems.push(rule('body/categoryId', 'exists', 'Categoria inexistente nesta organização'));
    }
    if (input.productionMode === 'made_to_order') {
      if (!input.stationTypeId) {
        problems.push(
          rule(
            'body/stationTypeId',
            'required',
            'Um produto feito por pedido precisa de uma posição',
          ),
        );
      } else if (!catalog.stationTypes.some((s) => s.id === input.stationTypeId)) {
        problems.push(
          rule('body/stationTypeId', 'exists', 'Posição inexistente nesta organização'),
        );
      }
    } else if (input.productionMode === 'ready_stock') {
      // Opcional: a posição que repõe o stock (as batatas → a fritadeira). Não gera ticket;
      // conta para a vista de volume dessa posição (plano, §5).
      if (input.stationTypeId && !catalog.stationTypes.some((s) => s.id === input.stationTypeId)) {
        problems.push(
          rule('body/stationTypeId', 'exists', 'Posição inexistente nesta organização'),
        );
      }
    } else if (input.stationTypeId) {
      problems.push(
        rule('body/stationTypeId', 'forbidden', 'Um produto sem cozinha não tem posição'),
      );
    }
    input.optionGroups.forEach((group, i) => {
      if (group.minSelect > group.maxSelect) {
        problems.push(
          rule(`body/optionGroups/${i}/minSelect`, 'range', 'minSelect não pode exceder maxSelect'),
        );
      }
      if (group.maxSelect > group.options.length) {
        problems.push(
          rule(
            `body/optionGroups/${i}/maxSelect`,
            'range',
            'maxSelect não pode exceder o número de opções',
          ),
        );
      }
    });
    return problems;
  }

  /**
   * Converte o que o gestor escreveu nos grupos guardados. Um grupo/opção com `id`
   * tem de existir no produto atual, e mantém os preços que já tinha.
   */
  function mergeGroups(
    input: ProductInput['optionGroups'],
    current: OptionGroup[],
    problems: ErrorDetail[],
  ): OptionGroup[] {
    const currentOptions = new Map(current.flatMap((g) => g.options).map((o) => [o.id, o]));
    const currentGroups = new Set(current.map((g) => g.id));
    return input.map((group, gi) => {
      if (group.id && !currentGroups.has(group.id)) {
        problems.push(
          rule(`body/optionGroups/${gi}/id`, 'exists', 'Grupo inexistente neste produto'),
        );
      }
      return {
        id: group.id ?? randomUUID(),
        name: group.name,
        minSelect: group.minSelect,
        maxSelect: group.maxSelect,
        options: group.options.map((option, oi) => {
          const existing = option.id ? currentOptions.get(option.id) : undefined;
          if (option.id && !existing) {
            problems.push(
              rule(
                `body/optionGroups/${gi}/options/${oi}/id`,
                'exists',
                'Opção inexistente neste produto',
              ),
            );
          }
          return {
            id: option.id ?? randomUUID(),
            name: option.name,
            prices: existing?.prices ?? [],
          };
        }),
      };
    });
  }

  function productData(
    input: ProductInput,
    optionGroups: OptionGroup[],
    prices: PriceEntry[],
    imageId: string | undefined,
  ): ProductData {
    return {
      categoryId: input.categoryId,
      name: input.name.trim(),
      description: input.description?.trim() || undefined,
      sortOrder: input.sortOrder ?? 0,
      allergens: input.allergens,
      productionMode: input.productionMode,
      stationTypeId: input.stationTypeId,
      imageId,
      prices,
      optionGroups,
    };
  }

  async function requireProduct(ctx: TenantContext, id: string): Promise<Product> {
    const product = await products.findById(ctx, id);
    if (!product) throw notFound();
    return product;
  }

  // ---------------------------------------------------------------- publicação

  /** Tudo o que falta para publicar: cada produto e opção ativos com preço em cada tabela. */
  function missingPrices(catalog: CatalogData, active: Product[]): ErrorDetail[] {
    const problems: ErrorDetail[] = [];
    for (const list of catalog.priceLists) {
      for (const product of active) {
        if (!product.prices.some((p) => p.priceListId === list.id)) {
          problems.push(
            rule(
              `products/${product.id}`,
              'price',
              `"${product.name}" sem preço na tabela "${list.name}"`,
            ),
          );
        }
        for (const option of product.optionGroups.flatMap((g) => g.options)) {
          if (!option.prices.some((p) => p.priceListId === list.id)) {
            problems.push(
              rule(
                `products/${product.id}/options/${option.id}`,
                'price',
                `"${product.name} / ${option.name}" sem preço na tabela "${list.name}"`,
              ),
            );
          }
        }
      }
    }
    return problems;
  }

  /** O menu de uma loja: a fotografia com os preços da SUA tabela. */
  function menuForStore(
    snapshot: MenuSnapshot,
    versionId: string,
    organization: { name: string; slug: string; currency: string },
    store: Store,
    priceListId: string,
    availability: { soldOut: ReadonlySet<string>; disabled: ReadonlySet<string> },
  ): StoreMenu {
    const priceIn = (prices: PriceEntry[]) =>
      prices.find((p) => p.priceListId === priceListId)?.cents;
    const categories = snapshot.categories.map((category) => ({
      id: category.id,
      name: category.name,
      products: snapshot.products
        // Os que esta loja não serve não aparecem (nem esgotados: não são desta loja).
        .filter((p) => p.categoryId === category.id && !availability.disabled.has(p.id))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'pt'))
        .flatMap((product) => {
          const priceCents = priceIn(product.prices);
          // Uma tabela criada depois da publicação ainda não tem preços nesta versão:
          // o produto não aparece, em vez de aparecer sem preço.
          if (priceCents === undefined) return [];
          return [
            {
              id: product.id,
              name: product.name,
              ...(product.description ? { description: product.description } : {}),
              allergens: product.allergens,
              ...(product.imageId ? { imageId: product.imageId } : {}),
              priceCents,
              soldOut: availability.soldOut.has(product.id),
              optionGroups: product.optionGroups.map((group) => ({
                id: group.id,
                name: group.name,
                minSelect: group.minSelect,
                maxSelect: group.maxSelect,
                options: group.options.flatMap((option) => {
                  const cents = priceIn(option.prices);
                  return cents === undefined
                    ? []
                    : [{ id: option.id, name: option.name, priceCents: cents }];
                }),
              })),
            },
          ];
        }),
    }));
    return {
      versionId,
      currency: organization.currency,
      organization: { name: organization.name, slug: organization.slug },
      store: { id: store.id, name: store.name, slug: store.slug },
      categories: categories.filter((c) => c.products.length > 0),
    };
  }

  return {
    // ---------------------------------------------------------------- categorias

    async listCategories(ctx: TenantContext) {
      return (await catalogs.get(ctx)).categories;
    },

    async createCategory(ctx: TenantContext, input: CreateCategory) {
      const { categories } = await catalogs.get(ctx);
      const category = {
        id: randomUUID(),
        name: input.name.trim(),
        // Por omissão vai para o fim.
        sortOrder: input.sortOrder ?? (categories.at(-1)?.sortOrder ?? -10) + 10,
      };
      await catalogs.addCategory(ctx, category);
      return category;
    },

    async updateCategory(ctx: TenantContext, id: string, patch: UpdateCategory) {
      const category = await catalogs.updateCategory(ctx, id, {
        ...patch,
        ...(patch.name ? { name: patch.name.trim() } : {}),
      });
      if (!category) throw notFound();
      return category;
    },

    async deleteCategory(ctx: TenantContext, id: string) {
      if ((await products.countActiveUsing(ctx, { categoryId: id })) > 0) {
        throw conflict('A categoria ainda tem produtos');
      }
      if (!(await catalogs.removeCategory(ctx, id))) throw notFound();
    },

    // ---------------------------------------------------------------- posições

    async listStationTypes(ctx: TenantContext) {
      return (await catalogs.get(ctx)).stationTypes;
    },

    async createStationType(ctx: TenantContext, name: string) {
      const stationType = { id: randomUUID(), name: name.trim() };
      await catalogs.addStationType(ctx, stationType);
      return stationType;
    },

    async renameStationType(ctx: TenantContext, id: string, name: string) {
      const stationType = await catalogs.renameStationType(ctx, id, name.trim());
      if (!stationType) throw notFound();
      return stationType;
    },

    async deleteStationType(ctx: TenantContext, id: string) {
      if ((await products.countActiveUsing(ctx, { stationTypeId: id })) > 0) {
        throw conflict('A posição ainda tem produtos');
      }
      if (!(await catalogs.removeStationType(ctx, id))) throw notFound();
    },

    // ---------------------------------------------------------------- tabelas de preços

    async listPriceLists(ctx: TenantContext) {
      return (await catalogs.get(ctx)).priceLists;
    },

    async createPriceList(ctx: TenantContext, name: string) {
      const priceList = { id: randomUUID(), name: name.trim() };
      await catalogs.addPriceList(ctx, priceList);
      return priceList;
    },

    async renamePriceList(ctx: TenantContext, id: string, name: string) {
      const priceList = await catalogs.renamePriceList(ctx, id, name.trim());
      if (!priceList) throw notFound();
      return priceList;
    },

    async assignPriceList(ctx: StoreContext, priceListId: string, who: AuditContext) {
      const [{ priceLists }, before] = await Promise.all([catalogs.get(ctx), stores.getStore(ctx)]);
      const chosen = priceLists.find((p) => p.id === priceListId);
      if (!chosen) {
        throw unprocessable('Tabela de preços inexistente', [
          rule('body/priceListId', 'exists', 'Não existe nesta organização'),
        ]);
      }
      // A mudança e o seu registo na auditoria: os dois ou nenhum.
      await inTransaction(async () => {
        await stores.setStorePriceList(ctx, priceListId);
        await deps.audit(ctx, who, {
          action: 'store.price_list',
          target: { type: 'store', id: ctx.storeId, label: before.name },
          before: { priceListId: before.priceListId ?? null },
          after: { priceListId, name: chosen.name },
        });
      });
      return stores.getStore(ctx);
    },

    // ---------------------------------------------------------------- produtos

    async listProducts(ctx: TenantContext) {
      return products.list(ctx, { includeArchived: false });
    },

    getProduct: requireProduct,

    async createProduct(ctx: TenantContext, input: ProductInput) {
      const problems = validateProduct(input, await catalogs.get(ctx));
      const groups = mergeGroups(input.optionGroups, [], problems);
      if (problems.length > 0) throw unprocessable('Produto inválido', problems);
      return products.create(ctx, productData(input, groups, [], undefined));
    },

    async replaceProduct(ctx: TenantContext, id: string, input: ProductInput) {
      const current = await requireProduct(ctx, id);
      const problems = validateProduct(input, await catalogs.get(ctx));
      const groups = mergeGroups(input.optionGroups, current.optionGroups, problems);
      if (problems.length > 0) throw unprocessable('Produto inválido', problems);
      const updated = await products.replace(
        ctx,
        id,
        productData(input, groups, current.prices, current.imageId),
      );
      if (!updated) throw notFound();
      return updated;
    },

    async archiveProduct(ctx: TenantContext, id: string) {
      if (!(await products.archive(ctx, id))) throw notFound();
    },

    /** Substitui todos os preços do produto e das opções. Só com `price:edit`. */
    async setProductPrices(
      ctx: TenantContext,
      id: string,
      input: ProductPrices,
      who: AuditContext,
    ) {
      const [current, catalog] = await Promise.all([requireProduct(ctx, id), catalogs.get(ctx)]);
      const listIds = new Set(catalog.priceLists.map((p) => p.id));
      const optionIds = new Set(current.optionGroups.flatMap((g) => g.options).map((o) => o.id));
      const problems: ErrorDetail[] = [];

      const checkEntries = (entries: PriceEntry[], field: string) => {
        const seen = new Set<string>();
        entries.forEach((entry, i) => {
          if (!listIds.has(entry.priceListId)) {
            problems.push(rule(`${field}/${i}/priceListId`, 'exists', 'Tabela inexistente'));
          }
          if (seen.has(entry.priceListId)) {
            problems.push(rule(`${field}/${i}/priceListId`, 'unique', 'Tabela repetida'));
          }
          seen.add(entry.priceListId);
        });
      };
      checkEntries(input.prices, 'body/prices');
      const optionPrices = new Map<string, PriceEntry[]>();
      input.options.forEach((entry, i) => {
        if (!optionIds.has(entry.optionId)) {
          problems.push(
            rule(`body/options/${i}/optionId`, 'exists', 'Opção inexistente neste produto'),
          );
        }
        checkEntries(entry.prices, `body/options/${i}/prices`);
        optionPrices.set(entry.optionId, entry.prices);
      });
      if (problems.length > 0) throw unprocessable('Preços inválidos', problems);

      const optionGroups = current.optionGroups.map((group) => ({
        ...group,
        options: group.options.map((o) => ({ ...o, prices: optionPrices.get(o.id) ?? [] })),
      }));
      const updated = await inTransaction(async () => {
        const replaced = await products.replace(ctx, id, {
          ...current,
          prices: input.prices,
          optionGroups,
        });
        if (!replaced) throw notFound();
        // O antes e o depois: a auditoria mostra exatamente que preço mudou, e quem mudou.
        await deps.audit(ctx, who, {
          action: 'price.update',
          target: { type: 'product', id, label: current.name },
          before: {
            prices: current.prices,
            options: current.optionGroups.flatMap((g) =>
              g.options.map((o) => ({ optionId: o.id, prices: o.prices })),
            ),
          },
          after: input,
        });
        return replaced;
      });
      return updated;
    },

    // ---------------------------------------------------------------- fotos

    /**
     * Põe (ou troca) a foto de um produto do rascunho. Primeiro guarda as três larguras
     * com um id NOVO; depois aponta o produto para ele, com a auditoria, numa transação.
     * A foto antiga NÃO se apaga: as versões já publicadas do menu ainda a mostram. Se a
     * transação falhar, ficam objetos órfãos no armazenamento (inofensivos: ninguém os
     * aponta), que uma limpeza periódica pode apagar.
     */
    async setProductImage(
      ctx: TenantContext,
      id: string,
      upload: Buffer,
      who: AuditContext,
    ): Promise<Product> {
      const current = await requireProduct(ctx, id);
      let variants: Map<ImageWidth, Buffer>;
      try {
        variants = await toWebpVariants(upload);
      } catch (error) {
        if (error instanceof UnsupportedImageError) throw unsupportedMediaType(error.message);
        throw error;
      }
      const imageId = randomUUID();
      for (const [width, body] of variants) {
        await deps.storage.put(imageKey(imageId, width), body, 'image/webp');
      }
      return changeImage(ctx, current, imageId, who);
    },

    /** Tira a foto do rascunho (as versões publicadas continuam com a sua). */
    async removeProductImage(ctx: TenantContext, id: string, who: AuditContext) {
      const current = await requireProduct(ctx, id);
      if (!current.imageId) return current;
      return changeImage(ctx, current, undefined, who);
    },

    /** Uma largura de uma foto, para servir. null se não existe. */
    async image(imageId: string, width: ImageWidth): Promise<StoredObject | null> {
      if (!IMAGE_WIDTHS.includes(width)) return null;
      return deps.storage.get(imageKey(imageId, width));
    },

    // ---------------------------------------------------------------- versões do menu

    async listVersions(ctx: TenantContext): Promise<MenuVersionSummary[]> {
      const [records, catalog] = await Promise.all([versions.list(ctx, 50), catalogs.get(ctx)]);
      return records.map((r) => summaryOf(r, catalog.activeMenuVersionId));
    },

    /**
     * Publica o rascunho como uma versão imutável. Sem data (ou com uma que já passou),
     * entra em vigor já: criar a versão e ativá-la acontecem numa TRANSAÇÃO (nunca fica
     * uma versão ativa que não existe, nem uma criada que devia estar ativa e não está).
     * Com uma data futura, fica AGENDADA: as lojas continuam com a atual, e o worker
     * ativa-a a essa hora (`activateDue`).
     */
    async publish(
      ctx: TenantContext,
      userId: string,
      who: AuditContext,
      input: PublishMenu = {},
    ): Promise<MenuVersionSummary> {
      const at = now();
      const requested = input.effectiveFrom ? new Date(input.effectiveFrom) : at;
      if (requested.getTime() - at.getTime() > MAX_SCHEDULE_MS) {
        throw unprocessable('Só se agenda até um ano à frente', [
          rule('body/effectiveFrom', 'range', 'Até um ano a partir de agora'),
        ]);
      }
      const scheduled = requested > at;
      const effectiveFrom = scheduled ? requested : at;
      const { catalog, snapshot } = await publishableSnapshot(ctx);

      const record = await inTransaction(async () => {
        const created = await versions.create(ctx, {
          snapshot,
          publishedBy: userId,
          effectiveFrom,
          pending: scheduled,
        });
        if (!scheduled) await catalogs.setActiveVersion(ctx, created.id);
        await deps.audit(ctx, who, {
          action: 'menu.publish',
          target: { type: 'menuVersion', id: created.id },
          before: { activeMenuVersionId: catalog.activeMenuVersionId ?? null },
          after: {
            effectiveFrom: effectiveFrom.toISOString(),
            scheduled,
            productCount: created.productCount,
          },
        });
        return created;
      });

      // Depois do commit: avisar todas as lojas (quiosques e menus online recarregam).
      if (!scheduled) await announceVersion(ctx, record.id);
      return summaryOf(record, scheduled ? catalog.activeMenuVersionId : record.id);
    },

    /** Cancela uma versão agendada, antes da hora. Depois de entrar em vigor: 409. */
    async cancelVersion(ctx: TenantContext, versionId: string, who: AuditContext) {
      const record = await versions.findRecord(ctx, versionId);
      if (!record) throw notFound();
      if (!record.pending) {
        throw conflict(
          record.cancelledAt ? 'Esta versão já foi cancelada' : 'Esta versão já entrou em vigor',
        );
      }
      await inTransaction(async () => {
        // Atómico: o worker pode estar a ativá-la neste instante; só um dos dois ganha.
        if (!(await versions.cancel(ctx, versionId, now()))) {
          throw conflict('Esta versão acabou de entrar em vigor');
        }
        await deps.audit(ctx, who, {
          action: 'menu.cancel',
          target: { type: 'menuVersion', id: versionId },
          before: { effectiveFrom: record.effectiveFrom },
        });
      });
      const catalog = await catalogs.get(ctx);
      const updated = await versions.findRecord(ctx, versionId);
      if (!updated) throw notFound();
      return summaryOf(updated, catalog.activeMenuVersionId);
    },

    /**
     * Repõe uma versão que já esteve em vigor: publica uma CÓPIA dela, em vigor já, com
     * `restoredFrom`. O histórico fica linear ("Z, reposta a partir de X") e a regra
     * "em vigor = a mais recente cuja hora chegou" não tem exceções (ADR 0005, nota).
     */
    async restoreVersion(
      ctx: TenantContext,
      versionId: string,
      userId: string,
      who: AuditContext,
    ): Promise<MenuVersionSummary> {
      const [record, snapshot, catalog] = [
        await versions.findRecord(ctx, versionId),
        await versions.findSnapshot(ctx, versionId),
        await catalogs.get(ctx),
      ];
      if (!record || !snapshot) throw notFound();
      if (!record.activatedAt) throw conflict('Só se repõe uma versão que já esteve em vigor');
      if (catalog.activeMenuVersionId === versionId) throw conflict('Esta versão já está em vigor');
      const created = await inTransaction(async () => {
        const copy = await versions.create(ctx, {
          snapshot,
          publishedBy: userId,
          effectiveFrom: now(),
          pending: false,
          restoredFrom: versionId,
        });
        await catalogs.setActiveVersion(ctx, copy.id);
        await deps.audit(ctx, who, {
          action: 'menu.restore',
          target: { type: 'menuVersion', id: copy.id },
          before: { activeMenuVersionId: catalog.activeMenuVersionId ?? null },
          after: { activeMenuVersionId: copy.id, restoredFrom: versionId },
        });
        return copy;
      });
      await announceVersion(ctx, created.id);
      return summaryOf(created, created.id);
    },

    /**
     * TAREFA DO WORKER: põe em vigor as versões agendadas cuja hora chegou. Uma
     * organização de cada vez: a pendente mais recente ganha; as mais antigas (que nunca
     * chegaram a estar em vigor, ex.: duas agendadas para antes desta passagem) ficam
     * "ultrapassadas". Sem lock: a troca é um compare-and-swap, e só quem ganha avisa.
     * Devolve quantas versões pôs em vigor.
     */
    async activateDue(): Promise<number> {
      let activated = 0;
      for (let i = 0; i < MAX_ACTIVATIONS_PER_RUN; i++) {
        const at = now();
        const organizationId = await versions.nextDueOrganization(at);
        if (!organizationId) break;
        const ctx: TenantContext = { organizationId };
        const due = await versions.duePending(ctx, at);
        const newest = due[0];
        if (!newest) continue;
        const catalog = await catalogs.get(ctx);
        const current = catalog.activeMenuVersionId
          ? await versions.findRecord(ctx, catalog.activeMenuVersionId)
          : null;
        // Uma publicação imediata MAIS RECENTE já está em vigor: a agendada ficou para trás.
        const superseded = current !== null && current.effectiveFrom > newest.effectiveFrom;
        const won = await inTransaction(async () => {
          const swapped =
            !superseded &&
            (await catalogs.swapActiveVersion(ctx, catalog.activeMenuVersionId, newest.id));
          await versions.markActivated(
            ctx,
            due.map((v) => v.id),
            at,
          );
          if (swapped) {
            await deps.audit(ctx, systemAuditContext('worker', randomUUID()), {
              action: 'menu.activate',
              target: { type: 'menuVersion', id: newest.id },
              before: { activeMenuVersionId: catalog.activeMenuVersionId ?? null },
              after: { activeMenuVersionId: newest.id, effectiveFrom: newest.effectiveFrom },
            });
          }
          return swapped;
        });
        if (won) {
          await announceVersion(ctx, newest.id);
          activated += 1;
        }
      }
      return activated;
    },

    /**
     * O menu "como o cliente vê" numa loja, de um rascunho ou de uma versão que ainda
     * não está em vigor (ex.: uma agendada). Com o que está esgotado agora na loja.
     */
    async preview(
      ctx: TenantContext,
      storeId: string,
      version: 'draft' | string,
    ): Promise<MenuPreview> {
      // A loja tem de ser desta organização (senão 404, como qualquer recurso de outro inquilino).
      const store = await stores.getStore({ ...ctx, storeId });
      const found = await stores.findPublicStoreById(storeId);
      if (!found || found.organization.id !== ctx.organizationId) throw notFound();
      if (!store.priceListId) {
        throw unprocessable('Esta loja ainda não tem tabela de preços');
      }
      const snapshot =
        version === 'draft'
          ? (await draftSnapshot(ctx)).snapshot
          : await versions.findSnapshot(ctx, version);
      if (!snapshot) throw notFound();
      const availability = await deps.availability({ ...ctx, storeId });
      const { versionId: _v, ...menu } = menuForStore(
        snapshot,
        version === 'draft' ? '' : version,
        found.organization,
        store,
        store.priceListId,
        availability,
      );
      return { version, menu };
    },

    /**
     * O que muda entre duas fotografias do menu: por omissão, da versão em vigor para o
     * rascunho ("o que muda se publicar"). A comparação é a função pura `diffSnapshots`.
     */
    async diff(ctx: TenantContext, query: MenuDiffQuery): Promise<MenuDiff> {
      const from = await resolveSnapshot(ctx, query.from ?? 'active');
      const to = await resolveSnapshot(ctx, query.to ?? 'draft');
      return diffSnapshots(from, to);
    },

    // ---------------------------------------------------------------- para os pedidos

    /**
     * O menu ativo da loja com os preços da sua tabela, para o `orders` calcular o
     * pedido. É a ÚNICA fonte de preços de um pedido: o browser nunca envia preços.
     */
    async pricedMenu(storeId: string): Promise<PricedMenu | null> {
      const found = await stores.findPublicStoreById(storeId);
      const priceListId = found?.store.priceListId;
      if (!found || !priceListId) return null;
      const ctx = { organizationId: found.organization.id };
      const { activeMenuVersionId } = await catalogs.get(ctx);
      if (!activeMenuVersionId) return null;
      const snapshot = await versions.findSnapshot(ctx, activeMenuVersionId);
      if (!snapshot) return null;
      const { soldOut, disabled } = await deps.availability({
        organizationId: found.organization.id,
        storeId,
      });

      const priceIn = (prices: PriceEntry[]) =>
        prices.find((p) => p.priceListId === priceListId)?.cents;
      const products = new Map<string, PricedProduct>();
      for (const product of snapshot.products) {
        const priceCents = priceIn(product.prices);
        if (priceCents === undefined) continue;
        products.set(product.id, {
          id: product.id,
          name: product.name,
          priceCents,
          productionMode: product.productionMode,
          stationTypeId: product.stationTypeId,
          soldOut: soldOut.has(product.id),
          // Fica no mapa (para o `availability` o poder voltar a ativar), marcado.
          enabled: !disabled.has(product.id),
          groups: product.optionGroups.map((group) => ({
            id: group.id,
            name: group.name,
            minSelect: group.minSelect,
            maxSelect: group.maxSelect,
            options: group.options.flatMap((option) => {
              const cents = priceIn(option.prices);
              return cents === undefined
                ? []
                : [{ id: option.id, name: option.name, priceCents: cents }];
            }),
          })),
        });
      }
      return {
        organizationId: found.organization.id,
        store: found.store,
        currency: found.organization.currency,
        versionId: activeMenuVersionId,
        products,
      };
    },

    // ---------------------------------------------------------------- menu público

    /**
     * null = esta loja não tem menu (não existe, sem tabela de preços ou nada publicado).
     * O `etag` muda quando muda a versão, a tabela da loja ou o que está esgotado:
     * é a chave de cache.
     */
    async storeMenu(
      orgSlug: string,
      storeSlug: string,
    ): Promise<{ menu: StoreMenu; etag: string } | null> {
      return menuOf(await stores.findPublicStore(orgSlug, storeSlug));
    },

    /** O mesmo menu, pelo id da loja (o quiosque, a caixa e o KDS só conhecem o id). */
    async storeMenuById(storeId: string): Promise<{ menu: StoreMenu; etag: string } | null> {
      return menuOf(await stores.findPublicStoreById(storeId));
    },
  };

  /** O rascunho como fotografia (produtos ativos), sem validar se está completo. */
  async function draftSnapshot(ctx: TenantContext) {
    const catalog = await catalogs.get(ctx);
    const active = await products.list(ctx, { includeArchived: false });
    const snapshot: MenuSnapshot = {
      categories: catalog.categories,
      stationTypes: catalog.stationTypes,
      priceLists: catalog.priceLists,
      products: active.map(({ id, archived: _a, updatedAt: _u, ...data }) => ({ id, ...data })),
    };
    return { catalog, active, snapshot };
  }

  /** O rascunho, se puder ser publicado: com tabelas, com produtos e com todos os preços. */
  async function publishableSnapshot(ctx: TenantContext) {
    const { catalog, active, snapshot } = await draftSnapshot(ctx);
    if (catalog.priceLists.length === 0) {
      throw unprocessable('Crie pelo menos uma tabela de preços antes de publicar');
    }
    if (active.length === 0) throw unprocessable('O catálogo não tem produtos');
    const problems = missingPrices(catalog, active);
    if (problems.length > 0) throw unprocessable('Há produtos sem preço', problems);
    return { catalog, snapshot };
  }

  /** A versão em vigor, o rascunho ou uma versão pelo id, para comparar. */
  async function resolveSnapshot(ctx: TenantContext, ref: string): Promise<LabeledSnapshot> {
    if (ref === 'draft') return { label: 'draft', snapshot: (await draftSnapshot(ctx)).snapshot };
    const id = ref === 'active' ? (await catalogs.get(ctx)).activeMenuVersionId : ref;
    // Nada publicado ainda: compara-se com um menu vazio (tudo aparece como novo).
    if (id === undefined) return { label: 'empty', snapshot: EMPTY_SNAPSHOT };
    const snapshot = await versions.findSnapshot(ctx, id);
    if (!snapshot) throw notFound('Versão do menu não encontrada');
    return { label: id, snapshot };
  }

  /** Depois do commit: todas as lojas da organização recarregam o menu. */
  async function announceVersion(ctx: TenantContext, versionId: string) {
    const event: MenuPublishedEvent = { type: 'menu.published', payload: { versionId } };
    for (const storeId of await stores.storeIdsOf(ctx)) {
      await bus.publish(`menu:${storeId}`, event);
    }
  }

  /** Aponta o produto para outra foto (ou nenhuma), com a auditoria, numa transação. */
  async function changeImage(
    ctx: TenantContext,
    current: Product,
    imageId: string | undefined,
    who: AuditContext,
  ): Promise<Product> {
    const { id, archived: _a, updatedAt: _u, ...data } = current;
    return inTransaction(async () => {
      const updated = await products.replace(ctx, id, { ...data, imageId });
      if (!updated) throw notFound();
      await deps.audit(ctx, who, {
        action: 'product.image',
        target: { type: 'product', id, label: current.name },
        before: { imageId: current.imageId ?? null },
        after: { imageId: imageId ?? null },
      });
      return updated;
    });
  }

  /**
   * O menu público de uma loja já encontrada (pelo endereço ou pelo id): a versão ativa,
   * com os preços da tabela da loja e o que está esgotado. Declarada depois do `return`,
   * mas as declarações de função são içadas (hoisting).
   */
  async function menuOf(
    found: Awaited<ReturnType<StoreDirectory['findPublicStore']>>,
  ): Promise<{ menu: StoreMenu; etag: string } | null> {
    if (!found?.store.priceListId) return null;
    const ctx = { organizationId: found.organization.id };
    const { activeMenuVersionId } = await catalogs.get(ctx);
    if (!activeMenuVersionId) return null;
    const snapshot = await versions.findSnapshot(ctx, activeMenuVersionId);
    if (!snapshot) return null;
    const { priceListId } = found.store;
    const availability = await deps.availability({ ...ctx, storeId: found.store.id });
    return {
      menu: menuForStore(
        snapshot,
        activeMenuVersionId,
        found.organization,
        found.store,
        priceListId,
        availability,
      ),
      etag: `"${activeMenuVersionId}.${priceListId}.${availability.version}"`,
    };
  }
}

export type CatalogService = ReturnType<typeof createCatalogService>;
