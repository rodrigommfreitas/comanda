import type { FastifyRequest } from 'fastify';
import type { DeviceKind, OrgRole, StoreRole } from '@comanda/contract';
import type { Permission } from '../permissions.ts';
import type { TenantContext } from '../tenancy-context.ts';

/**
 * Who is making the request, whichever port it came through (plan, §3: "three ports, one
 * identity"): a person's session or a paired screen's credential.
 * (A guest's access to ONE order is a cookie for that order, checked in `orders`.)
 */
export type UserPrincipal = {
  readonly kind: 'user';
  readonly userId: string;
  readonly sessionId: string;
};

/** A paired screen: it belongs to ONE store, and its type decides what it can do. */
export type DevicePrincipal = {
  readonly kind: 'device';
  readonly deviceId: string;
  readonly organizationId: string;
  readonly storeId: string;
  readonly deviceKind: DeviceKind;
  readonly stationTypeIds: readonly string[];
};

export type Principal = UserPrincipal | DevicePrincipal;

/** A principal's key (to close its real-time connections when revoking). */
export function principalKey(principal: Principal): string {
  return principal.kind === 'user' ? `user:${principal.userId}` : `device:${principal.deviceId}`;
}

/** The key of ONE session of a person (to close only that session's connections). */
export function sessionKey(sessionId: string): string {
  return `session:${sessionId}`;
}

/**
 * Every key a principal's connections can be closed by: the person (e.g. removed from a
 * store) and the session (e.g. ended on another device); or the screen.
 */
export function principalKeys(principal: Principal): string[] {
  return principal.kind === 'user'
    ? [principalKey(principal), sessionKey(principal.sessionId)]
    : [principalKey(principal)];
}

/** A port: reads the request (a cookie) and returns the Principal, or null if it is not its own. */
export type Door = (request: FastifyRequest) => Promise<Principal | null>;

/** A Principal's tenant and effective permissions on a resource. */
export interface Access {
  readonly tenant: TenantContext;
  readonly permissions: ReadonlySet<Permission>;
  readonly orgRole: OrgRole | undefined;
  readonly storeRole: StoreRole | undefined;
  /**
   * Only on a station KDS: the stations it is limited to. `undefined` = all of them
   * (people and other devices).
   */
  readonly stationTypeIds: readonly string[] | undefined;
}

/**
 * Implemented by the `tenancy` module, for PEOPLE. It is the ONLY place where a resource
 * is looked up without a tenant context, because this is where the context is born.
 * Returns null when the person has no role there (→ 404, never 403).
 * (Devices are resolved without the database: see `accessForStore`.)
 */
export interface AccessResolver {
  forOrganization(userId: string, organizationId: string): Promise<Access | null>;
  forStore(userId: string, storeId: string): Promise<Access | null>;
}

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
    /** Preenchido pelas guardas `requireAccess` / `requirePermission`. */
    access: Access | null;
  }
}
