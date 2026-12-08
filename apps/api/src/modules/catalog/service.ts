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

/** Scheduling up to a year ahead (beyond that is almost certainly a date mistake). */
const MAX_SCHEDULE_MS = 366 * 24 * 60 * 60 * 1000;
/** How many organizations the worker handles per pass (the next pass continues). */
const MAX_ACTIVATIONS_PER_RUN = 100;

/** A version's state, seen from the organization's active version. */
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

/** What `catalog` needs from `tenancy`, without knowing its collection. */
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

/** A product ready to be ordered: only this store's price, and what the kitchen needs. */
export interface PricedProduct {
  id: string;
  name: string;
  priceCents: number;
  productionMode: Product['productionMode'];
  stationTypeId: string | undefined;
  /** Sold out in this store right now: an order with it is refused (422). */
  soldOut: boolean;
  /** Does the store serve it? Disabled, it is not on the menu, and an order with it is refused (422). */
  enabled: boolean;
  groups: {
    id: string;
    name: string;
    minSelect: number;
    maxSelect: number;
    options: { id: string; name: string; priceCents: number }[];
  }[];
}

/** A store's active menu, in the shape the `orders` module uses to compute prices. */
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
   * What is sold out and what the store does not serve (`availability` module), and the
   * version for the ETag.
   */
  availability(ctx: StoreContext): Promise<{
    soldOut: ReadonlySet<string>;
    disabled: ReadonlySet<string>;
    version: number;
  }>;
  bus: EventBus;
  /** Where images are stored (S3 or memory). */
  storage: ObjectStorage;
  /** Prices and menu versions are sensitive actions: they are audited (`audit` module). */
  audit: AuditRecorder;
  now?: () => Date;
}

/** Messages for rules JSON Schema cannot express (relations between fields). */
function rule(field: string, ruleName: string, message: string): ErrorDetail {
  return { field, rule: ruleName, message };
}

export function createCatalogService(deps: CatalogDeps) {
  const { catalogs, products, versions, stores, bus } = deps;
  const now = deps.now ?? (() => new Date());

  // ---------------------------------------------------------------- product validation

  /** Product rules that depend on the organization catalog (→ 422). */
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
      // Optional: the station that restocks it (fries → the fryer). It creates no ticket;
      // it counts for that station's volume view (plan, §5).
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
   * Turns what the manager wrote into the stored groups. A group/option with an `id`
   * must exist in the current product, and keeps the prices it had.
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

  // ---------------------------------------------------------------- publishing

  /** Everything missing before publishing: every active product and option with a price in each list. */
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

  /** A store's menu: the snapshot with ITS price list prices. */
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
        // Products this store does not serve do not appear (not even as sold out: they are not this store's).
        .filter((p) => p.categoryId === category.id && !availability.disabled.has(p.id))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'pt'))
        .flatMap((product) => {
          const priceCents = priceIn(product.prices);
          // A price list created after publishing has no prices in this version yet:
          // the product does not appear, rather than appearing without a price.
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
        // By default it goes to the end.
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

    // ---------------------------------------------------------------- stations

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

    // ---------------------------------------------------------------- price lists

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
      // The change and its audit entry: both or neither.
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

    /** Replaces every product and option price. Only with `price:edit`. */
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
        // The before and after: the audit log shows exactly which price changed, and who changed it.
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
     * Sets (or replaces) the image of a draft product. First it stores the three widths
     * with a NEW id; then it points the product at it, with the audit entry, in a transaction.
     * The old image is NOT deleted: already published menu versions still show it. If the
     * transaction fails, orphan objects remain in storage (harmless: nothing points at
     * them), which a periodic cleanup can delete.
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

    /** Removes the image from the draft (published versions keep theirs). */
    async removeProductImage(ctx: TenantContext, id: string, who: AuditContext) {
      const current = await requireProduct(ctx, id);
      if (!current.imageId) return current;
      return changeImage(ctx, current, undefined, who);
    },

    /** One width of an image, to serve. null if it does not exist. */
    async image(imageId: string, width: ImageWidth): Promise<StoredObject | null> {
      if (!IMAGE_WIDTHS.includes(width)) return null;
      return deps.storage.get(imageKey(imageId, width));
    },

    // ---------------------------------------------------------------- menu versions

    async listVersions(ctx: TenantContext): Promise<MenuVersionSummary[]> {
      const [records, catalog] = await Promise.all([versions.list(ctx, 50), catalogs.get(ctx)]);
      return records.map((r) => summaryOf(r, catalog.activeMenuVersionId));
    },

    /**
     * Publishes the draft as an immutable version. Without a date (or with one already past),
     * it takes effect now: creating the version and activating it happen in a TRANSACTION
     * (there is never an active version that does not exist, nor a created one that should be active and is not).
     * With a future date, it is SCHEDULED: the stores keep the current one, and the worker
     * activates it at that time (`activateDue`).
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

      // After the commit: notify every store (kiosks and online menus reload).
      if (!scheduled) await announceVersion(ctx, record.id);
      return summaryOf(record, scheduled ? catalog.activeMenuVersionId : record.id);
    },

    /** Cancels a scheduled version, before its time. Once active: 409. */
    async cancelVersion(ctx: TenantContext, versionId: string, who: AuditContext) {
      const record = await versions.findRecord(ctx, versionId);
      if (!record) throw notFound();
      if (!record.pending) {
        throw conflict(
          record.cancelledAt ? 'Esta versão já foi cancelada' : 'Esta versão já entrou em vigor',
        );
      }
      await inTransaction(async () => {
        // Atomic: the worker may be activating it right now; only one of the two wins.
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
     * Restores a version that was once active: publishes a COPY of it, active now, with
     * `restoredFrom`. The history stays linear ("Z, restored from X") and the rule
     * "active = the newest whose time has come" has no exceptions (ADR 0005, note).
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
     * WORKER TASK: activates the scheduled versions whose time has come. One organization
     * at a time: the newest pending version wins; the older ones (which were never active,
     * e.g. two scheduled before this pass) are "overtaken". No lock: the swap is a
     * compare-and-swap, and only the winner notifies.
     * Returns how many versions it activated.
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
        // A NEWER immediate publish is already active: the scheduled one was left behind.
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
     * The menu "as the customer sees it" in a store, from a draft or a version that is not
     * active yet (e.g. a scheduled one). With what is sold out in the store right now.
     */
    async preview(
      ctx: TenantContext,
      storeId: string,
      version: 'draft' | string,
    ): Promise<MenuPreview> {
      // The store must belong to this organization (otherwise 404, like any other tenant's resource).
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
     * What changes between two menu snapshots: by default, from the active version to the
     * draft ("what changes if I publish"). The comparison is the pure function `diffSnapshots`.
     */
    async diff(ctx: TenantContext, query: MenuDiffQuery): Promise<MenuDiff> {
      const from = await resolveSnapshot(ctx, query.from ?? 'active');
      const to = await resolveSnapshot(ctx, query.to ?? 'draft');
      return diffSnapshots(from, to);
    },

    // ---------------------------------------------------------------- for orders

    /**
     * The store's active menu with its price list prices, for `orders` to price the order.
     * It is the ONLY source of an order's prices: the browser never sends prices.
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
          // It stays in the map (so `availability` can re-enable it), flagged.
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

    // ---------------------------------------------------------------- public menu

    /**
     * null = this store has no menu (it does not exist, has no price list or nothing is published).
     * The `etag` changes when the version, the store price list or what is sold out changes:
     * it is the cache key.
     */
    async storeMenu(
      orgSlug: string,
      storeSlug: string,
    ): Promise<{ menu: StoreMenu; etag: string } | null> {
      return menuOf(await stores.findPublicStore(orgSlug, storeSlug));
    },

    /** The same menu, by store id (the kiosk, the counter and the KDS only know the id). */
    async storeMenuById(storeId: string): Promise<{ menu: StoreMenu; etag: string } | null> {
      return menuOf(await stores.findPublicStoreById(storeId));
    },
  };

  /** The draft as a snapshot (active products), without checking it is complete. */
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

  /** The draft, if it can be published: with price lists, products and every price. */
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

  /** The active version, the draft or a version by id, for comparing. */
  async function resolveSnapshot(ctx: TenantContext, ref: string): Promise<LabeledSnapshot> {
    if (ref === 'draft') return { label: 'draft', snapshot: (await draftSnapshot(ctx)).snapshot };
    const id = ref === 'active' ? (await catalogs.get(ctx)).activeMenuVersionId : ref;
    // Nothing published yet: compare against an empty menu (everything shows as new).
    if (id === undefined) return { label: 'empty', snapshot: EMPTY_SNAPSHOT };
    const snapshot = await versions.findSnapshot(ctx, id);
    if (!snapshot) throw notFound('Versão do menu não encontrada');
    return { label: id, snapshot };
  }

  /** After the commit: every store of the organization reloads the menu. */
  async function announceVersion(ctx: TenantContext, versionId: string) {
    const event: MenuPublishedEvent = { type: 'menu.published', payload: { versionId } };
    for (const storeId of await stores.storeIdsOf(ctx)) {
      await bus.publish(`menu:${storeId}`, event);
    }
  }

  /** Points the product at another image (or none), with the audit entry, in a transaction. */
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
   * The public menu of an already found store (by address or by id): the active version,
   * with the store price list prices and what is sold out. Declared after the `return`,
   * but function declarations are hoisted.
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
