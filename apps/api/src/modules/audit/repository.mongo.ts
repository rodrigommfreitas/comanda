import type { AuditAction } from '@comanda/contract';
import type { AuditActor } from '../../platform/audit.ts';
import { afterCursor, type CursorPosition } from '../../platform/cursor.ts';
import type { TenantContext } from '../../platform/tenancy-context.ts';
import { AuditModel } from './model.ts';
import type { AuditRecord, AuditRepository } from './repository.ts';

type Stored = Omit<AuditRecord, 'id'> & { _id: string; action: AuditAction; actor: AuditActor };

const toRecord = ({ _id, ...rest }: Stored): AuditRecord => ({ id: _id, ...rest });

export class MongoAuditRepository implements AuditRepository {
  async insert(record: Omit<AuditRecord, 'id'>) {
    // With an array, to use the action's transaction session (AsyncLocalStorage).
    await AuditModel.create([record]);
  }

  async page(ctx: TenantContext, after: CursorPosition | null, limit: number) {
    const scope =
      ctx.storeId === undefined
        ? { organizationId: ctx.organizationId }
        : { organizationId: ctx.organizationId, storeId: ctx.storeId };
    const docs = await AuditModel.find({ ...scope, ...afterCursor('at', after) })
      .sort({ at: -1, _id: -1 })
      .limit(limit + 1)
      .lean<Stored[]>();
    return docs.map(toRecord);
  }
}
