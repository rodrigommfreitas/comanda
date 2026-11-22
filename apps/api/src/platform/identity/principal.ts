import type { FastifyRequest } from 'fastify';
import type { OrgRole, StoreRole } from '@comanda/contract';
import type { Permission } from '../permissions.ts';
import type { TenantContext } from '../tenancy-context.ts';

/**
 * Quem está a fazer o pedido, venha de que porta vier (plano, §3: "três portas, uma
 * identidade"). Por agora só existe a sessão de pessoa; o dispositivo e o convidado
 * acrescentam-se como novos ramos.
 */
export type Principal = {
  readonly kind: 'user';
  readonly userId: string;
  readonly sessionId: string;
};

/** Uma porta: lê o pedido (um cookie) e devolve o Principal, ou null se não for a sua. */
export type Door = (request: FastifyRequest) => Promise<Principal | null>;

/** O inquilino e as permissões efetivas de um Principal sobre um recurso. */
export interface Access {
  readonly tenant: TenantContext;
  readonly permissions: ReadonlySet<Permission>;
  readonly orgRole: OrgRole | undefined;
  readonly storeRole: StoreRole | undefined;
}

/**
 * Implementado pelo módulo `tenancy`. É o ÚNICO sítio onde se procura um recurso sem
 * contexto de inquilino, porque é aqui que o contexto nasce.
 * Devolve null quando a pessoa não tem nenhum papel ali (→ 404, nunca 403).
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
