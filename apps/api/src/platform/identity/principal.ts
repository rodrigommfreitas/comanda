import type { FastifyRequest } from 'fastify';
import type { DeviceKind, OrgRole, StoreRole } from '@comanda/contract';
import type { Permission } from '../permissions.ts';
import type { TenantContext } from '../tenancy-context.ts';

/**
 * Quem está a fazer o pedido, venha de que porta vier (plano, §3: "três portas, uma
 * identidade"): a sessão de uma pessoa ou a credencial de um ecrã emparelhado.
 * (O acesso do convidado a UM pedido é um cookie desse pedido, verificado no `orders`.)
 */
export type UserPrincipal = {
  readonly kind: 'user';
  readonly userId: string;
  readonly sessionId: string;
};

/** Um ecrã emparelhado: pertence a UMA loja, e o tipo decide o que pode fazer. */
export type DevicePrincipal = {
  readonly kind: 'device';
  readonly deviceId: string;
  readonly organizationId: string;
  readonly storeId: string;
  readonly deviceKind: DeviceKind;
  readonly stationTypeIds: readonly string[];
};

export type Principal = UserPrincipal | DevicePrincipal;

/** A chave de um principal (para fechar as suas ligações em tempo real ao revogar). */
export function principalKey(principal: Principal): string {
  return principal.kind === 'user' ? `user:${principal.userId}` : `device:${principal.deviceId}`;
}

/** A chave de UMA sessão de uma pessoa (para fechar só as ligações dessa sessão). */
export function sessionKey(sessionId: string): string {
  return `session:${sessionId}`;
}

/**
 * Todas as chaves por que as ligações de um principal se podem fechar: a pessoa (ex.:
 * removida de uma loja) e a sessão (ex.: terminada noutro dispositivo); ou o ecrã.
 */
export function principalKeys(principal: Principal): string[] {
  return principal.kind === 'user'
    ? [principalKey(principal), sessionKey(principal.sessionId)]
    : [principalKey(principal)];
}

/** Uma porta: lê o pedido (um cookie) e devolve o Principal, ou null se não for a sua. */
export type Door = (request: FastifyRequest) => Promise<Principal | null>;

/** O inquilino e as permissões efetivas de um Principal sobre um recurso. */
export interface Access {
  readonly tenant: TenantContext;
  readonly permissions: ReadonlySet<Permission>;
  readonly orgRole: OrgRole | undefined;
  readonly storeRole: StoreRole | undefined;
  /**
   * Só num KDS de posição: as posições a que está limitado. `undefined` = todas
   * (pessoas e outros dispositivos).
   */
  readonly stationTypeIds: readonly string[] | undefined;
}

/**
 * Implementado pelo módulo `tenancy`, para PESSOAS. É o ÚNICO sítio onde se procura um
 * recurso sem contexto de inquilino, porque é aqui que o contexto nasce.
 * Devolve null quando a pessoa não tem nenhum papel ali (→ 404, nunca 403).
 * (Os dispositivos resolvem-se sem base de dados: ver `accessForStore`.)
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
