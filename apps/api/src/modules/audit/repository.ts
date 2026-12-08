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
   * With `ctx.storeId`: only that store's entries. Without it: every entry of the
   * organization (the brand's and all stores'). Returns up to `limit + 1`, to know whether there are more.
   */
  page(ctx: TenantContext, after: CursorPosition | null, limit: number): Promise<AuditRecord[]>;
}
