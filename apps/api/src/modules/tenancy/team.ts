import type {
  CreateOrgInvite,
  CreateStoreInvite,
  InviteCreated,
  InviteSummary,
  Member,
  OrgRole,
  StoreRole,
} from '@comanda/contract';
import type { AuditContext, AuditRecorder } from '../../platform/audit.ts';
import { inTransaction } from '../../platform/db/mongo.ts';
import { forbidden, gone, notFound, unprocessable } from '../../platform/errors.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import {
  generateToken,
  hashToken,
  principalRevoked,
  PRINCIPALS_CHANNEL,
  type Access,
} from '../../platform/identity/index.ts';
import type { StoreContext, TenantContext } from '../../platform/tenancy-context.ts';
import type {
  InviteRecord,
  InviteRepository,
  OrganizationRepository,
  StoreRepository,
} from './repository.ts';

/** An invite is valid for 72 hours (plan, §3). */
export const INVITE_TTL_MS = 72 * 60 * 60 * 1000;

/** The store roles a store manager can grant: those below their own. */
const BELOW_STORE_MANAGER: readonly StoreRole[] = ['cashier', 'kitchen'];

const STORE_ROLES: readonly string[] = ['store_manager', 'cashier', 'kitchen'];
const isStoreRole = (role: string): role is StoreRole => STORE_ROLES.includes(role);
const isOrgRole = (role: string): role is OrgRole => !STORE_ROLES.includes(role);

export interface UserCard {
  name: string;
  email: string;
}

export interface TeamDeps {
  orgs: OrganizationRepository;
  stores: StoreRepository;
  invites: InviteRepository;
  /** People's name and email (`identity` module). */
  users(ids: string[]): Promise<Map<string, UserCard>>;
  audit: AuditRecorder;
  bus: EventBus;
  now?: () => Date;
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();

/**
 * The team (plan, §3): single-use invites in both scopes, the member list and removal,
 * which immediately cuts that person's real-time connections in that tenant.
 */
export function createTeamService(deps: TeamDeps) {
  const { orgs, stores, invites } = deps;
  const now = deps.now ?? (() => new Date());

  async function createInvite(
    ctx: TenantContext,
    input: { email: string; role: OrgRole | StoreRole },
    who: AuditContext,
  ): Promise<InviteCreated> {
    const token = generateToken();
    const email = normalizeEmail(input.email);
    const expiresAt = new Date(now().getTime() + INVITE_TTL_MS);
    // The invite and its audit entry: both or neither.
    const invite = await inTransaction(async () => {
      const created = await invites.create({
        tokenHash: hashToken(token),
        organizationId: ctx.organizationId,
        storeId: ctx.storeId,
        email,
        role: input.role,
        invitedBy: who.actor.id,
        expiresAt,
      });
      await deps.audit(ctx, who, {
        action: 'member.invite',
        target: { type: 'invite', id: created.id, label: email },
        after: { email, role: input.role },
      });
      return created;
    });
    // The token only exists here: the database keeps the hash. The inviter sends the link.
    return {
      id: invite.id,
      path: `/invite/${token}`,
      email,
      role: invite.role,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** The invite by token; used or expired → 410 (it existed, but is no longer valid). */
  async function usableInvite(token: string): Promise<InviteRecord> {
    const invite = await invites.findByTokenHash(hashToken(token));
    if (!invite) throw notFound('Convite desconhecido');
    if (invite.usedAt) throw gone('Este convite já foi usado');
    if (invite.expiresAt <= now()) throw gone('Este convite expirou: peça um novo');
    return invite;
  }

  async function members(list: { userId: string; role: OrgRole | StoreRole }[]): Promise<Member[]> {
    const cards = await deps.users(list.map((m) => m.userId));
    return list.map((m) => ({
      userId: m.userId,
      name: cards.get(m.userId)?.name ?? 'Pessoa removida',
      email: cards.get(m.userId)?.email ?? '',
      role: m.role,
    }));
  }

  /** After the commit: closes this person's SSE connections in these stores (on every instance). */
  async function cutConnections(userId: string, storeIds: string[]) {
    await deps.bus.publish(PRINCIPALS_CHANNEL, principalRevoked(`user:${userId}`, storeIds));
  }

  return {
    /** The owner invites to any organization role. */
    inviteToOrganization(ctx: TenantContext, input: CreateOrgInvite, who: AuditContext) {
      return createInvite({ organizationId: ctx.organizationId }, input, who);
    },

    /**
     * For a store: the owner (organization role) invites to any role; a store manager
     * only to the roles below their own (cashier and kitchen).
     */
    async inviteToStore(
      ctx: StoreContext,
      inviter: Access,
      input: CreateStoreInvite,
      who: AuditContext,
    ) {
      if (!inviter.orgRole && !BELOW_STORE_MANAGER.includes(input.role)) {
        throw forbidden('Um gerente de loja só convida para caixa ou cozinha');
      }
      return createInvite(ctx, input, who);
    },

    /** What the link shows before accepting (without the invited email). */
    async summary(token: string): Promise<InviteSummary> {
      const invite = await usableInvite(token);
      const organization = await orgs.findByIdPublic(invite.organizationId);
      const store = invite.storeId ? await stores.findByIdPublic(invite.storeId) : null;
      if (!organization || (invite.storeId && !store))
        throw gone('O destino deste convite já não existe');
      return {
        organizationName: organization.name,
        ...(store ? { storeName: store.name } : {}),
        role: invite.role,
        expiresAt: invite.expiresAt.toISOString(),
      };
    },

    /**
     * Accepting: only the account with the invited email (403 for another). Marks the invite
     * used (atomic: two clicks → one 200 and one 410), grants the role and audits, in a transaction.
     */
    async accept(token: string, userId: string, who: AuditContext): Promise<void> {
      const invite = await usableInvite(token);
      const card = (await deps.users([userId])).get(userId);
      if (!card || normalizeEmail(card.email) !== invite.email) {
        throw forbidden('Este convite é para outro email: entre com a conta convidada');
      }
      const ctx: TenantContext = invite.storeId
        ? { organizationId: invite.organizationId, storeId: invite.storeId }
        : { organizationId: invite.organizationId };
      await inTransaction(async () => {
        if (!(await invites.markUsed(invite.id, userId, now()))) {
          throw gone('Este convite já foi usado');
        }
        const { role } = invite;
        const added =
          ctx.storeId !== undefined && isStoreRole(role)
            ? await stores.setMember({ ...ctx, storeId: ctx.storeId }, userId, role)
            : isOrgRole(role)
              ? await orgs.setMember(ctx, userId, role)
              : false;
        if (!added) throw gone('O destino deste convite já não existe');
        await deps.audit(ctx, who, {
          action: 'member.join',
          target: { type: 'user', id: userId, label: card.name },
          after: { role },
        });
      });
    },

    async organizationMembers(ctx: TenantContext): Promise<Member[]> {
      return members(await orgs.listMembers(ctx));
    },

    async storeMembers(ctx: StoreContext): Promise<Member[]> {
      return members(await stores.listMembers(ctx));
    },

    /**
     * Removes from the organization. Never the last owner (422). Then closes this person's
     * connections in every store of the organization. REST needs nothing else: roles are
     * read from the database on every request.
     */
    async removeFromOrganization(ctx: TenantContext, userId: string, who: AuditContext) {
      const before = await orgs.roleOf(ctx.organizationId, userId);
      await inTransaction(async () => {
        const result = await orgs.removeMember(ctx, userId);
        if (result === 'not_member') throw notFound('Esta pessoa não é membro da organização');
        if (result === 'last_owner') {
          throw unprocessable('A organização precisa de pelo menos um dono');
        }
        await deps.audit(ctx, who, {
          action: 'member.remove',
          target: { type: 'user', id: userId },
          before: { role: before ?? null },
        });
      });
      await cutConnections(userId, await stores.listIds(ctx));
    },

    /** Removes from a store. A store manager cannot remove another manager (403). */
    async removeFromStore(ctx: StoreContext, remover: Access, userId: string, who: AuditContext) {
      const record = await stores.accessRecord(ctx.storeId, userId);
      const role = record?.role;
      if (!role) throw notFound('Esta pessoa não é membro da loja');
      if (!remover.orgRole && !BELOW_STORE_MANAGER.includes(role)) {
        throw forbidden('Um gerente de loja só remove caixa ou cozinha');
      }
      await inTransaction(async () => {
        if (!(await stores.removeMember(ctx, userId))) throw notFound();
        await deps.audit(ctx, who, {
          action: 'member.remove',
          target: { type: 'user', id: userId },
          before: { role },
        });
      });
      await cutConnections(userId, [ctx.storeId]);
    },
  };
}

export type TeamService = ReturnType<typeof createTeamService>;
