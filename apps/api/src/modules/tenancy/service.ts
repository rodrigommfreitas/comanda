import type {
  CreateOrganization,
  CreateStore,
  OrgMembership,
  OrgRole,
  StoreMembership,
  StoreRole,
  UpdateStore,
} from '@comanda/contract';
import { conflict, notFound, unprocessable } from '../../platform/errors.ts';
import type { Access, AccessResolver } from '../../platform/identity/index.ts';
import { effectivePermissions } from '../../platform/permissions.ts';
import type { StoreContext, TenantContext } from '../../platform/tenancy-context.ts';
import type { OrganizationRepository, StoreRepository } from './repository.ts';

const DEFAULT_TIMEZONE = 'Europe/Lisbon';
const DEFAULT_ORDER_PREFIX = 'A';

/** O JSON Schema não sabe que fusos existem: pergunta-se ao próprio Intl. */
function assertTimeZone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw unprocessable('Fuso horário desconhecido', [
      { field: 'body/timezone', rule: 'timezone', message: `"${timezone}" não é um fuso IANA` },
    ]);
  }
}

export function createTenancyService(orgs: OrganizationRepository, stores: StoreRepository) {
  /**
   * Resolução de acesso (as guardas chamam isto). Permissões efetivas = papel na
   * organização ∪ papel nesta loja. Lido da base de dados em cada pedido.
   */
  const access: AccessResolver = {
    async forOrganization(userId, organizationId): Promise<Access | null> {
      const orgRole = await orgs.roleOf(organizationId, userId);
      // Quem só tem papel numa loja também "vê" a organização (ex.: listar as suas lojas),
      // mas sem permissões de organização.
      if (!orgRole && !(await stores.isMemberOfAnyStore(organizationId, userId))) return null;
      return {
        tenant: { organizationId },
        permissions: effectivePermissions({ orgRole }),
        orgRole,
        storeRole: undefined,
      };
    },

    async forStore(userId, storeId): Promise<Access | null> {
      const record = await stores.accessRecord(storeId, userId);
      if (!record) return null;
      const orgRole = await orgs.roleOf(record.organizationId, userId);
      const storeRole = record.role;
      if (!orgRole && !storeRole) return null;
      return {
        tenant: { organizationId: record.organizationId, storeId },
        permissions: effectivePermissions({ orgRole, storeRole }),
        orgRole,
        storeRole,
      };
    },
  };

  return {
    access,

    async createOrganization(userId: string, input: CreateOrganization) {
      const org = await orgs.create({ ...input, ownerId: userId });
      if (!org) throw conflict(`Já existe uma organização com o endereço "${input.slug}"`);
      return org;
    },

    async getOrganization(ctx: TenantContext) {
      const org = await orgs.findById(ctx);
      if (!org) throw notFound();
      return org;
    },

    async createStore(ctx: TenantContext, input: CreateStore) {
      const timezone = input.timezone ?? DEFAULT_TIMEZONE;
      assertTimeZone(timezone);
      const store = await stores.create(ctx, {
        slug: input.slug,
        name: input.name,
        timezone,
        orderPrefix: input.orderPrefix ?? DEFAULT_ORDER_PREFIX,
      });
      if (!store) throw conflict(`Já existe uma loja com o endereço "${input.slug}"`);
      return store;
    },

    /** Com papel na organização vê todas as lojas; só com papel em lojas, vê essas. */
    async listStores(accessToOrg: Access, userId: string) {
      return stores.list(accessToOrg.tenant, accessToOrg.orgRole ? {} : { memberUserId: userId });
    },

    async getStore(ctx: StoreContext) {
      const store = await stores.findById(ctx);
      if (!store) throw notFound();
      return store;
    },

    async updateStore(ctx: StoreContext, patch: UpdateStore) {
      if (patch.timezone !== undefined) assertTimeZone(patch.timezone);
      const store = await stores.update(ctx, patch);
      if (!store) throw notFound();
      return store;
    },

    async memberships(
      userId: string,
    ): Promise<{ organizations: OrgMembership[]; stores: StoreMembership[] }> {
      const [organizations, storeList] = await Promise.all([
        orgs.listForMember(userId),
        stores.listForMember(userId),
      ]);
      return { organizations, stores: storeList };
    },

    /** Sem rota ainda (chega com os convites): usado pelo seed e pelos testes. */
    async setOrganizationMember(ctx: TenantContext, userId: string, role: OrgRole) {
      if (!(await orgs.setMember(ctx, userId, role))) throw notFound();
    },

    async setStoreMember(ctx: StoreContext, userId: string, role: StoreRole) {
      if (!(await stores.setMember(ctx, userId, role))) throw notFound();
    },
  };
}

export type TenancyService = ReturnType<typeof createTenancyService>;
