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
 * Every method that reads or changes tenant data receives the context first and adds
 * the filter on its own. The exceptions are marked and justified.
 */
export interface OrganizationRepository {
  /** Exception: the organization does not exist yet. Returns null if the slug is taken. */
  create(input: { name: string; slug: string; ownerId: string }): Promise<Organization | null>;
  findById(ctx: TenantContext): Promise<Organization | null>;
  /** The name or the store policy. */
  update(ctx: TenantContext, patch: UpdateOrganization): Promise<Organization | null>;
  /** Exception (access resolution): a person's role, to CREATE the context. */
  roleOf(organizationId: string, userId: string): Promise<OrgRole | undefined>;
  /** Exception: the person's own organizations, across all tenants (for `me`). */
  listForMember(userId: string): Promise<OrgMembership[]>;
  /** Adds or replaces the role. Used by the seed and the tests. */
  setMember(ctx: TenantContext, userId: string, role: OrgRole): Promise<boolean>;
  listMembers(ctx: TenantContext): Promise<{ userId: string; role: OrgRole }[]>;
  /**
   * Removes a member. Never the last owner: that condition is in the update filter
   * (atomic, even with two owners removing each other at the same time).
   */
  removeMember(
    ctx: TenantContext,
    userId: string,
  ): Promise<'removed' | 'not_member' | 'last_owner'>;
  /**
   * Exception (account deletion: the data belongs to the person, across all tenants): the
   * organizations where they are the ONLY owner.
   */
  soleOwnerOf(userId: string): Promise<{ id: string; name: string }[]>;
  /** Exception (account deletion): leaves every organization; never one only they own. */
  leaveAll(userId: string): Promise<void>;
  /** Exception (public data): the organization of a publicly found store. */
  findByIdPublic(organizationId: string): Promise<Organization | null>;
  /** Exception (public data): the `/[org]/…` address gives the tenant. */
  findBySlug(slug: string): Promise<Organization | null>;
}

export interface StoreAccessRecord {
  organizationId: string;
  role: StoreRole | undefined;
}

export interface StoreRepository {
  /** Returns null if the slug already exists in this organization. */
  create(
    ctx: TenantContext,
    input: { slug: string; name: string; timezone: string; orderPrefix: string },
  ): Promise<Store | null>;
  findById(ctx: StoreContext): Promise<Store | null>;
  /** With `memberUserId`, only the stores where that person has a role. */
  list(ctx: TenantContext, filter: { memberUserId?: string }): Promise<Store[]>;
  update(ctx: StoreContext, patch: UpdateStore): Promise<Store | null>;
  /** Exception (access resolution): the store's organization and the person's role in it. */
  accessRecord(storeId: string, userId: string): Promise<StoreAccessRecord | null>;
  /** Exception (access resolution): do they have a role in any store of this organization? */
  isMemberOfAnyStore(organizationId: string, userId: string): Promise<boolean>;
  /** Exception: the person's own stores, across all tenants (for `me`). */
  listForMember(userId: string): Promise<StoreMembership[]>;
  setMember(ctx: StoreContext, userId: string, role: StoreRole): Promise<boolean>;
  listMembers(ctx: StoreContext): Promise<{ userId: string; role: StoreRole }[]>;
  removeMember(ctx: StoreContext, userId: string): Promise<boolean>;
  /** Exception (account deletion): leaves every store. Returns those stores' ids. */
  leaveAll(userId: string): Promise<string[]>;
  setPriceList(ctx: StoreContext, priceListId: string): Promise<boolean>;
  /** Exception (public request): the store by id, to find the tenant. */
  findByIdPublic(storeId: string): Promise<Store | null>;
  /** Public: the store by slug, within an already known organization. */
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
   * Context exception: whoever opens the link only has the token. The tenant comes from
   * the invite itself, which was created with it.
   */
  findByTokenHash(tokenHash: string): Promise<InviteRecord | null>;
  /** Single use and atomic: only if not used yet and not expired. */
  markUsed(id: string, userId: string, now: Date): Promise<boolean>;
}
