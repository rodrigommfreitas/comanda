import type { FastifyRequest } from 'fastify';
import { forbidden, HttpError, notFound, unauthorized } from '../errors.ts';
import { DEVICE_GRANTS, type Permission } from '../permissions.ts';
import type { Access, AccessResolver, Principal } from './principal.ts';

/** De que parâmetro da rota vem o recurso: `:oid` (organização) ou `:sid` (loja). */
export type Scope = { readonly org: string } | { readonly store: string };

function readParam(params: unknown, name: string): string {
  if (typeof params === 'object' && params !== null && name in params) {
    const value: unknown = Reflect.get(params, name);
    if (typeof value === 'string') return value;
  }
  // Erro de programação: a guarda pede um parâmetro que a rota não declara.
  throw new HttpError(500, 'Internal Server Error', `Parâmetro ${name} em falta`);
}

/**
 * O acesso de qualquer principal a uma loja. Uma pessoa: os seus papéis (tenancy, lidos
 * da base de dados). Um dispositivo: o seu tipo, e só na sua própria loja.
 */
export async function accessForStore(
  resolver: AccessResolver,
  principal: Principal,
  storeId: string,
): Promise<Access | null> {
  if (principal.kind === 'user') return resolver.forStore(principal.userId, storeId);
  if (principal.storeId !== storeId) return null; // outra loja: 404
  return {
    tenant: { organizationId: principal.organizationId, storeId },
    permissions: new Set(DEVICE_GRANTS[principal.deviceKind]),
    orgRole: undefined,
    storeRole: undefined,
    stationTypeIds: principal.deviceKind === 'kds_station' ? principal.stationTypeIds : undefined,
  };
}

/** Pode usar esta posição? (um KDS de posição só as suas; os restantes, todas). */
export function canUseStation(access: Access, stationTypeId: string): boolean {
  return access.stationTypeIds === undefined || access.stationTypeIds.includes(stationTypeId);
}

/**
 * As guardas correm em `preHandler`, depois da validação: os parâmetros já são UUIDs.
 * As rotas pedem PERMISSÕES, nunca nomes de papéis.
 */
export function createGuards(resolver: AccessResolver) {
  /** Qualquer principal: pessoa ou dispositivo. */
  async function requireAuth(request: FastifyRequest): Promise<void> {
    if (!request.principal) throw unauthorized();
  }

  /** Só pessoas (ex.: criar uma organização, o "me"). Um dispositivo → 403. */
  async function requireUser(request: FastifyRequest): Promise<void> {
    if (!request.principal) throw unauthorized();
    if (request.principal.kind !== 'user') throw forbidden('Só para pessoas com conta');
  }

  async function resolve(request: FastifyRequest, scope: Scope): Promise<Access> {
    const principal = request.principal;
    if (!principal) throw unauthorized();
    const access =
      'org' in scope
        ? // Os dispositivos nunca têm acesso a rotas de organização (→ 404).
          principal.kind === 'user'
          ? await resolver.forOrganization(principal.userId, readParam(request.params, scope.org))
          : null
        : await accessForStore(resolver, principal, readParam(request.params, scope.store));
    // 404 antes de 403: a quem não tem nenhum papel ali, nem confirmamos que existe.
    if (!access) throw notFound();
    request.access = access;
    return access;
  }

  /** Qualquer papel no recurso basta (ex.: ver a loja). */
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

/** Para os handlers atrás de uma guarda: o Principal existe garantidamente. */
export function principalOf(request: FastifyRequest): Principal {
  if (!request.principal) throw unauthorized();
  return request.principal;
}

/** Para os handlers atrás de `requireUser`: o id da pessoa. */
export function userIdOf(request: FastifyRequest): string {
  const principal = principalOf(request);
  if (principal.kind !== 'user') throw forbidden('Só para pessoas com conta');
  return principal.userId;
}

/** Para os handlers atrás de `requireAccess`/`requirePermission`. */
export function accessOf(request: FastifyRequest): Access {
  if (!request.access) {
    throw new HttpError(500, 'Internal Server Error', 'Rota sem guarda de acesso');
  }
  return request.access;
}
