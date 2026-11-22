import type {
  OrgMembership,
  OrgRole,
  Organization,
  Store,
  StoreMembership,
  StoreRole,
  UpdateStore,
} from '@comanda/contract';
import type { StoreContext, TenantContext } from '../../platform/tenancy-context.ts';

/**
 * Todos os métodos que leem ou mudam dados de um inquilino recebem o contexto primeiro
 * e acrescentam o filtro sozinhos. As exceções estão assinaladas e justificadas.
 */
export interface OrganizationRepository {
  /** Exceção: a organização ainda não existe. Devolve null se o slug estiver ocupado. */
  create(input: { name: string; slug: string; ownerId: string }): Promise<Organization | null>;
  findById(ctx: TenantContext): Promise<Organization | null>;
  /** Exceção (resolução de acesso): o papel de uma pessoa, para CRIAR o contexto. */
  roleOf(organizationId: string, userId: string): Promise<OrgRole | undefined>;
  /** Exceção: as organizações da própria pessoa, em todos os inquilinos (para o `me`). */
  listForMember(userId: string): Promise<OrgMembership[]>;
  /** Acrescenta ou substitui o papel. Por agora só usado pelo seed e pelos testes. */
  setMember(ctx: TenantContext, userId: string, role: OrgRole): Promise<boolean>;
  /** Exceção (dados públicos): a organização de uma loja encontrada publicamente. */
  findByIdPublic(organizationId: string): Promise<Organization | null>;
  /** Exceção (dados públicos): o endereço `/[org]/…` dá o inquilino. */
  findBySlug(slug: string): Promise<Organization | null>;
}

export interface StoreAccessRecord {
  organizationId: string;
  role: StoreRole | undefined;
}

export interface StoreRepository {
  /** Devolve null se o slug já existir nesta organização. */
  create(
    ctx: TenantContext,
    input: { slug: string; name: string; timezone: string; orderPrefix: string },
  ): Promise<Store | null>;
  findById(ctx: StoreContext): Promise<Store | null>;
  /** Com `memberUserId`, só as lojas onde essa pessoa tem papel. */
  list(ctx: TenantContext, filter: { memberUserId?: string }): Promise<Store[]>;
  update(ctx: StoreContext, patch: UpdateStore): Promise<Store | null>;
  /** Exceção (resolução de acesso): a organização da loja e o papel da pessoa nela. */
  accessRecord(storeId: string, userId: string): Promise<StoreAccessRecord | null>;
  /** Exceção (resolução de acesso): tem papel em alguma loja desta organização? */
  isMemberOfAnyStore(organizationId: string, userId: string): Promise<boolean>;
  /** Exceção: as lojas da própria pessoa, em todos os inquilinos (para o `me`). */
  listForMember(userId: string): Promise<StoreMembership[]>;
  setMember(ctx: StoreContext, userId: string, role: StoreRole): Promise<boolean>;
  setPriceList(ctx: StoreContext, priceListId: string): Promise<boolean>;
  /** Exceção (pedido público): a loja pelo id, para descobrir o inquilino. */
  findByIdPublic(storeId: string): Promise<Store | null>;
  /** Público: a loja pelo slug, dentro de uma organização já conhecida. */
  findBySlug(ctx: TenantContext, slug: string): Promise<Store | null>;
  listIds(ctx: TenantContext): Promise<string[]>;
}
