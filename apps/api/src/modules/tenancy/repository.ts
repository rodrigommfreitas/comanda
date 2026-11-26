import type {
  Organization,
  OrgMembership,
  OrgRole,
  Store,
  StoreMembership,
  StoreRole,
  UpdateOrganization,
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
  /** O nome ou a política das lojas. */
  update(ctx: TenantContext, patch: UpdateOrganization): Promise<Organization | null>;
  /** Exceção (resolução de acesso): o papel de uma pessoa, para CRIAR o contexto. */
  roleOf(organizationId: string, userId: string): Promise<OrgRole | undefined>;
  /** Exceção: as organizações da própria pessoa, em todos os inquilinos (para o `me`). */
  listForMember(userId: string): Promise<OrgMembership[]>;
  /** Acrescenta ou substitui o papel. Por agora só usado pelo seed e pelos testes. */
  setMember(ctx: TenantContext, userId: string, role: OrgRole): Promise<boolean>;
  listMembers(ctx: TenantContext): Promise<{ userId: string; role: OrgRole }[]>;
  /**
   * Remove um membro. Nunca o último dono: essa condição está no filtro do update
   * (atómico, mesmo com dois donos a removerem-se um ao outro ao mesmo tempo).
   */
  removeMember(
    ctx: TenantContext,
    userId: string,
  ): Promise<'removed' | 'not_member' | 'last_owner'>;
  /**
   * Exceção (apagar a conta: os dados são da pessoa, em todos os inquilinos): as
   * organizações onde ela é a ÚNICA dona.
   */
  soleOwnerOf(userId: string): Promise<{ id: string; name: string }[]>;
  /** Exceção (apagar a conta): sai de todas as organizações; nunca da que só ela tem. */
  leaveAll(userId: string): Promise<void>;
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
  listMembers(ctx: StoreContext): Promise<{ userId: string; role: StoreRole }[]>;
  removeMember(ctx: StoreContext, userId: string): Promise<boolean>;
  /** Exceção (apagar a conta): sai de todas as lojas. Devolve os ids dessas lojas. */
  leaveAll(userId: string): Promise<string[]>;
  setPriceList(ctx: StoreContext, priceListId: string): Promise<boolean>;
  /** Exceção (pedido público): a loja pelo id, para descobrir o inquilino. */
  findByIdPublic(storeId: string): Promise<Store | null>;
  /** Público: a loja pelo slug, dentro de uma organização já conhecida. */
  findBySlug(ctx: TenantContext, slug: string): Promise<Store | null>;
  listIds(ctx: TenantContext): Promise<string[]>;
}

export interface InviteRecord {
  id: string;
  organizationId: string;
  storeId: string | undefined;
  email: string;
  role: OrgRole | StoreRole;
  invitedBy: string;
  expiresAt: Date;
  usedAt: Date | undefined;
}

export interface InviteRepository {
  create(input: Omit<InviteRecord, 'id' | 'usedAt'> & { tokenHash: string }): Promise<InviteRecord>;
  /**
   * Exceção ao contexto: quem abre a ligação só tem o token. O inquilino vem do próprio
   * convite, que foi criado com ele.
   */
  findByTokenHash(tokenHash: string): Promise<InviteRecord | null>;
  /** Uso único e atómico: só se ainda não foi usado e não expirou. */
  markUsed(id: string, userId: string, now: Date): Promise<boolean>;
}
