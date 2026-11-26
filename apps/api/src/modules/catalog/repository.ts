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

/** As listas da organização. Uma organização sem catálogo ainda tem listas vazias. */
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
   * Troca a versão em vigor só se ainda for `expected` (compare-and-swap). Duas cópias
   * do worker: só uma ganha, e só essa avisa as lojas.
   */
  swapActiveVersion(
    ctx: TenantContext,
    expected: string | undefined,
    next: string,
  ): Promise<boolean>;
}

/** Um produto tal como se grava (sem id, datas nem estado de arquivo). */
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

/** A fotografia publicada. Tem os preços de TODAS as tabelas; cada loja usa a sua. */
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
      /** true: agendada (o worker ativa-a); false: já em vigor (`activatedAt` = agora). */
      pending: boolean;
      restoredFrom?: string;
    },
  ): Promise<MenuVersionRecord>;
  findSnapshot(ctx: TenantContext, id: string): Promise<MenuSnapshot | null>;
  findRecord(ctx: TenantContext, id: string): Promise<MenuVersionRecord | null>;
  list(ctx: TenantContext, limit: number): Promise<MenuVersionRecord[]>;
  /** Cancela uma versão AINDA pendente (atómico: false se já foi ativada ou cancelada). */
  cancel(ctx: TenantContext, id: string, at: Date): Promise<boolean>;
  /** As pendentes desta organização cuja hora chegou, da mais recente para a mais antiga. */
  duePending(ctx: TenantContext, now: Date): Promise<MenuVersionRecord[]>;
  /** Deixam de estar pendentes (a mais recente entrou em vigor; as outras foram ultrapassadas). */
  markActivated(ctx: TenantContext, ids: string[], at: Date): Promise<void>;
  /**
   * TAREFA DO SISTEMA (sem inquilino, como o `expireOneDue`): a organização da pendente
   * mais antiga cuja hora chegou, ou null. O worker trata uma organização de cada vez.
   */
  nextDueOrganization(now: Date): Promise<string | null>;
}
