import type { AuditAction } from '@comanda/contract';
import type { AuditActor } from '../../platform/audit.ts';
import type { CursorPosition } from '../../platform/cursor.ts';
import type { TenantContext } from '../../platform/tenancy-context.ts';

export interface AuditRecord {
  id: string;
  organizationId: string;
  storeId?: string;
  at: Date;
  action: AuditAction;
  actor: AuditActor;
  target: { type: string; id: string; label?: string };
  reason?: string;
  before?: unknown;
  after?: unknown;
  requestId: string;
}

export interface AuditRepository {
  insert(record: Omit<AuditRecord, 'id'>): Promise<void>;
  /**
   * Com `ctx.storeId`: só as entradas dessa loja. Sem: todas as da organização (as da
   * marca e as de todas as lojas). Devolve até `limit + 1`, para saber se há mais.
   */
  page(ctx: TenantContext, after: CursorPosition | null, limit: number): Promise<AuditRecord[]>;
}
