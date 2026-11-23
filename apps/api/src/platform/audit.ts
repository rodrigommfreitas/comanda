import type { FastifyRequest } from 'fastify';
import type { AuditAction } from '@comanda/contract';
import type { TenantContext } from './tenancy-context.ts';

/** Quem fez a ação. O sistema (ex.: o webhook de um pagamento tardio) também é um ator. */
export type AuditActor =
  | { readonly kind: 'user'; readonly id: string }
  | { readonly kind: 'device'; readonly id: string }
  | { readonly kind: 'system'; readonly id: string };

/**
 * O "quem" e o "em que pedido HTTP" de uma ação sensível. A rota constrói-o
 * (`auditContextOf`) e passa-o EXPLICITAMENTE ao serviço: na assinatura do serviço vê-se
 * que a ação fica auditada, sem estado escondido.
 */
export interface AuditContext {
  readonly actor: AuditActor;
  readonly requestId: string;
}

export interface AuditEntryInput {
  readonly action: AuditAction;
  readonly target: { readonly type: string; readonly id: string; readonly label?: string };
  readonly reason?: string;
  readonly before?: unknown;
  readonly after?: unknown;
}

/**
 * Escreve uma entrada. Chama-se DENTRO da transação da ação: se a ação falhar, a
 * entrada também não fica (e vice-versa). Implementado pelo módulo `audit`.
 */
export type AuditRecorder = (
  ctx: TenantContext,
  who: AuditContext,
  entry: AuditEntryInput,
) => Promise<void>;

/** Para as rotas: o ator vem do Principal, o `requestId` é o mesmo dos logs. */
export function auditContextOf(request: FastifyRequest): AuditContext {
  const principal = request.principal;
  if (!principal) throw new Error('Ação auditada sem principal: falta a guarda na rota');
  return {
    actor:
      principal.kind === 'user'
        ? { kind: 'user', id: principal.userId }
        : { kind: 'device', id: principal.deviceId },
    requestId: request.id,
  };
}

/** Ações do próprio sistema (worker, webhooks), sem pedido de uma pessoa. */
export function systemAuditContext(id: string, requestId: string): AuditContext {
  return { actor: { kind: 'system', id }, requestId };
}
