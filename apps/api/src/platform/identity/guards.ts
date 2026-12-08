import type { FastifyRequest } from 'fastify';
import { forbidden, HttpError, notFound, unauthorized } from '../errors.ts';
import { DEVICE_GRANTS, type Permission } from '../permissions.ts';
import type { Access, AccessResolver, Principal } from './principal.ts';

/** Which route parameter the resource comes from: `:oid` (organization) or `:sid` (store). */
export type Scope = { readonly org: string } | { readonly store: string };

function readParam(params: unknown, name: string): string {
  if (typeof params === 'object' && params !== null && name in params) {
    const value: unknown = Reflect.get(params, name);
    if (typeof value === 'string') return value;
  }
  // Programming error: the guard asks for a parameter the route does not declare.
  throw new HttpError(500, 'Internal Server Error', `Parâmetro ${name} em falta`);
}

/**
 * Any principal's access to a store. A person: their roles (tenancy, read from the
 * database). A device: its type, and only in its own store.
 */
export async function accessForStore(
  resolver: AccessResolver,
  principal: Principal,
  storeId: string,
): Promise<Access | null> {
  if (principal.kind === 'user') return resolver.forStore(principal.userId, storeId);
  if (principal.storeId !== storeId) return null; // another store: 404
  return {
    tenant: { organizationId: principal.organizationId, storeId },
    permissions: new Set(DEVICE_GRANTS[principal.deviceKind]),
    orgRole: undefined,
    storeRole: undefined,
    stationTypeIds: principal.deviceKind === 'kds_station' ? principal.stationTypeIds : undefined,
  };
}

/** Can it use this station? (a station KDS only its own; everyone else, all of them). */
export function canUseStation(access: Access, stationTypeId: string): boolean {
  return access.stationTypeIds === undefined || access.stationTypeIds.includes(stationTypeId);
}

/**
 * Guards run in `preHandler`, after validation: the parameters are already UUIDs.
 * Routes ask for PERMISSIONS, never role names.
 */
export function createGuards(resolver: AccessResolver) {
  /** Any principal: a person or a device. */
  async function requireAuth(request: FastifyRequest): Promise<void> {
    if (!request.principal) throw unauthorized();
  }

  /** People only (e.g. creating an organization, "me"). A device → 403. */
  async function requireUser(request: FastifyRequest): Promise<void> {
    if (!request.principal) throw unauthorized();
    if (request.principal.kind !== 'user') throw forbidden('Só para pessoas com conta');
  }

  async function resolve(request: FastifyRequest, scope: Scope): Promise<Access> {
    const principal = request.principal;
    if (!principal) throw unauthorized();
    const access =
      'org' in scope
        ? // Devices never have access to organization routes (→ 404).
          principal.kind === 'user'
          ? await resolver.forOrganization(principal.userId, readParam(request.params, scope.org))
          : null
        : await accessForStore(resolver, principal, readParam(request.params, scope.store));
    // 404 before 403: to someone with no role there, we do not even confirm it exists.
    if (!access) throw notFound();
    request.access = access;
    return access;
  }

  /** Any role on the resource is enough (e.g. viewing the store). */
  function requireAccess(scope: Scope) {
    return async (request: FastifyRequest): Promise<void> => {
      await resolve(request, scope);
    };
  }

  function requirePermission(permission: Permission, scope: Scope) {
    return async (request: FastifyRequest): Promise<void> => {
      const access = await resolve(request, scope);
      if (!access.permissions.has(permission)) throw forbidden();
    };
  }

  return { requireAuth, requireUser, requireAccess, requirePermission };
}

export type Guards = ReturnType<typeof createGuards>;

/** For handlers behind a guard: the Principal is guaranteed to exist. */
export function principalOf(request: FastifyRequest): Principal {
  if (!request.principal) throw unauthorized();
  return request.principal;
}

/** For handlers behind `requireUser`: the person's id. */
export function userIdOf(request: FastifyRequest): string {
  const principal = principalOf(request);
  if (principal.kind !== 'user') throw forbidden('Só para pessoas com conta');
  return principal.userId;
}

/** For handlers behind `requireAccess`/`requirePermission`. */
export function accessOf(request: FastifyRequest): Access {
  if (!request.access) {
    throw new HttpError(500, 'Internal Server Error', 'Rota sem guarda de acesso');
  }
  return request.access;
}
