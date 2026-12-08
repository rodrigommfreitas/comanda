import type { FastifyRequest } from 'fastify';
import type { AuditAction } from '@comanda/contract';
import type { TenantContext } from './tenancy-context.ts';

/** Who performed the action. The system (e.g. the webhook of a late payment) is an actor too. */
export type AuditActor =
  | { readonly kind: 'user'; readonly id: string }
  | { readonly kind: 'device'; readonly id: string }
  | { readonly kind: 'system'; readonly id: string };

/**
 * The "who" and the "in which HTTP request" of a sensitive action. The route builds it
 * (`auditContextOf`) and passes it EXPLICITLY to the service: the service signature shows
 * that the action is audited, with no hidden state.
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
 * Writes an entry. Called INSIDE the action's transaction: if the action fails, the
 * entry is not kept either (and vice versa). Implemented by the `audit` module.
 */
export type AuditRecorder = (
  ctx: TenantContext,
  who: AuditContext,
  entry: AuditEntryInput,
) => Promise<void>;

/** For routes: the actor comes from the Principal, the `requestId` is the same as in the logs. */
export function auditContextOf(request: FastifyRequest): AuditContext {
  const principal = request.principal;
  if (!principal)
    throw new Error('Audited action without a principal: the route is missing its guard');
  return {
    actor:
      principal.kind === 'user'
        ? { kind: 'user', id: principal.userId }
        : { kind: 'device', id: principal.deviceId },
    requestId: request.id,
  };
}

/** Actions by the system itself (worker, webhooks), with no request from a person. */
export function systemAuditContext(id: string, requestId: string): AuditContext {
  return { actor: { kind: 'system', id }, requestId };
}
