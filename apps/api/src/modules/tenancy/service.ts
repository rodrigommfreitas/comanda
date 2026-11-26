import type {
  CreateOrganization,
  CreateStore,
  OrgMembership,
  OrgRole,
  StoreMembership,
  StoreRole,
  UpdateOrganization,
  UpdateStore,
} from '@comanda/contract';
import type { AuditContext, AuditRecorder } from '../../platform/audit.ts';
import { inTransaction } from '../../platform/db/mongo.ts';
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

export function createTenancyService(
  orgs: OrganizationRepository,
  stores: StoreRepository,
  audit: AuditRecorder,
) {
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
        stationTypeIds: undefined,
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
        stationTypeIds: undefined,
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

    /** O dono muda o nome ou a política das lojas; fica na auditoria (na mesma transação). */
    async updateOrganization(ctx: TenantContext, who: AuditContext, patch: UpdateOrganization) {
      const before = await orgs.findById(ctx);
      if (!before) throw notFound();
      return inTransaction(async () => {
        const after = await orgs.update(ctx, patch);
        if (!after) throw notFound();
        await audit(ctx, who, {
          action: 'org.settings',
          target: { type: 'organization', id: after.id, label: after.name },
          before: {
            name: before.name,
            managersCanDisableProducts: before.managersCanDisableProducts,
          },
          after: { name: after.name, managersCanDisableProducts: after.managersCanDisableProducts },
        });
        return after;
      });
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

    /**
     * Apagar a conta (chamado pelo `identity`, dentro da sua transação): sai de todas as
     * organizações e lojas. Se for a ÚNICA dona de uma organização, 409: a organização
     * ficaria sem ninguém que a gerisse. Uma operação de cada vez (transação).
     */
    async leaveAll(userId: string): Promise<string[]> {
      const sole = await orgs.soleOwnerOf(userId);
      if (sole.length > 0) {
        throw conflict(
          `Esta conta é a única dona de ${sole.map((o) => o.name).join(', ')}. Convide outra pessoa como dona antes de apagar a conta.`,
        );
      }
      await orgs.leaveAll(userId);
      return stores.leaveAll(userId);
    },

    /** Chamado pelo `catalog`, que valida antes que a tabela existe na organização. */
    async setStorePriceList(ctx: StoreContext, priceListId: string) {
      if (!(await stores.setPriceList(ctx, priceListId))) throw notFound();
    },

    /**
     * Dados públicos (menu do cliente): o endereço `/[org]/[loja]` dá o inquilino.
     * Devolve null se a organização ou a loja não existirem.
     */
    async findPublicStore(orgSlug: string, storeSlug: string) {
      const organization = await orgs.findBySlug(orgSlug);
      if (!organization) return null;
      const store = await stores.findBySlug({ organizationId: organization.id }, storeSlug);
      return store ? { organization, store } : null;
    },

    /**
     * Dados públicos (criar um pedido): a loja pelo id e a sua organização.
     * Quem chama é um cliente sem conta: o inquilino vem da loja, nunca do corpo.
     */
    async findPublicStoreById(storeId: string) {
      const store = await stores.findByIdPublic(storeId);
      if (!store) return null;
      const organization = await orgs.findByIdPublic(store.organizationId);
      return organization ? { organization, store } : null;
    },

    /** Todas as lojas da organização (relatórios da cadeia: nome e fuso de cada uma). */
    async storesOf(ctx: TenantContext) {
      return stores.list(ctx, {});
    },

    /** Para avisar todas as lojas (ex.: `menu.published`). */
    async storeIdsOf(ctx: TenantContext) {
      return stores.listIds(ctx);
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
