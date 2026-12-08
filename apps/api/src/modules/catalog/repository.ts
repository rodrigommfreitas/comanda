import type {
  Allergen,
  Category,
  OptionGroup,
  PriceEntry,
  PriceList,
  Product,
  ProductionMode,
  StationType,
  UpdateCategory,
} from '@comanda/contract';
import type { TenantContext } from '../../platform/tenancy-context.ts';

/** The organization lists. An organization without a catalog still has empty lists. */
export interface CatalogData {
  categories: Category[];
  stationTypes: StationType[];
  priceLists: PriceList[];
  activeMenuVersionId: string | undefined;
}

export interface CatalogRepository {
  get(ctx: TenantContext): Promise<CatalogData>;
  addCategory(ctx: TenantContext, category: Category): Promise<void>;
  updateCategory(ctx: TenantContext, id: string, patch: UpdateCategory): Promise<Category | null>;
  removeCategory(ctx: TenantContext, id: string): Promise<boolean>;
  addStationType(ctx: TenantContext, stationType: StationType): Promise<void>;
  renameStationType(ctx: TenantContext, id: string, name: string): Promise<StationType | null>;
  removeStationType(ctx: TenantContext, id: string): Promise<boolean>;
  addPriceList(ctx: TenantContext, priceList: PriceList): Promise<void>;
  renamePriceList(ctx: TenantContext, id: string, name: string): Promise<PriceList | null>;
  setActiveVersion(ctx: TenantContext, versionId: string): Promise<void>;
  /**
   * Swaps the active version only if it is still `expected` (compare-and-swap). Two worker
   * copies: only one wins, and only that one notifies the stores.
   */
  swapActiveVersion(
    ctx: TenantContext,
    expected: string | undefined,
    next: string,
  ): Promise<boolean>;
}

/** A product as stored (without id, dates or archive state). */
export interface ProductData {
  categoryId: string;
  name: string;
  description?: string | undefined;
  sortOrder: number;
  allergens: Allergen[];
  productionMode: ProductionMode;
  stationTypeId?: string | undefined;
  imageId?: string | undefined;
  prices: PriceEntry[];
  optionGroups: OptionGroup[];
}

export interface ProductRepository {
  list(ctx: TenantContext, filter: { includeArchived: boolean }): Promise<Product[]>;
  findById(ctx: TenantContext, id: string): Promise<Product | null>;
  create(ctx: TenantContext, data: ProductData): Promise<Product>;
  replace(ctx: TenantContext, id: string, data: ProductData): Promise<Product | null>;
  archive(ctx: TenantContext, id: string): Promise<boolean>;
  countActiveUsing(
    ctx: TenantContext,
    ref: { categoryId: string } | { stationTypeId: string },
  ): Promise<number>;
}

/** The published snapshot. It has the prices of ALL price lists; each store uses its own. */
export interface MenuSnapshot {
  categories: Category[];
  stationTypes: StationType[];
  priceLists: PriceList[];
  products: (ProductData & { id: string })[];
}

export interface MenuVersionRecord {
  id: string;
  effectiveFrom: string;
  publishedBy: string;
  productCount: number;
  pending: boolean;
  activatedAt: string | undefined;
  cancelledAt: string | undefined;
  restoredFrom: string | undefined;
}

export interface MenuVersionRepository {
  create(
    ctx: TenantContext,
    input: {
      snapshot: MenuSnapshot;
      publishedBy: string;
      effectiveFrom: Date;
      /** true: scheduled (the worker activates it); false: already active (`activatedAt` = now). */
      pending: boolean;
      restoredFrom?: string;
    },
  ): Promise<MenuVersionRecord>;
  findSnapshot(ctx: TenantContext, id: string): Promise<MenuSnapshot | null>;
  findRecord(ctx: TenantContext, id: string): Promise<MenuVersionRecord | null>;
  list(ctx: TenantContext, limit: number): Promise<MenuVersionRecord[]>;
  /** Cancels a STILL pending version (atomic: false if already activated or cancelled). */
  cancel(ctx: TenantContext, id: string, at: Date): Promise<boolean>;
  /** This organization's pending versions whose time has come, newest first. */
  duePending(ctx: TenantContext, now: Date): Promise<MenuVersionRecord[]>;
  /** They stop being pending (the newest became active; the others were overtaken). */
  markActivated(ctx: TenantContext, ids: string[], at: Date): Promise<void>;
  /**
   * SYSTEM TASK (no tenant, like `expireOneDue`): the organization of the oldest pending
   * version whose time has come, or null. The worker handles one organization at a time.
   */
  nextDueOrganization(now: Date): Promise<string | null>;
}
