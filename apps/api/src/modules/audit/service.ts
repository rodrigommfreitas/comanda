import type { AuditEntry, AuditPage } from '@comanda/contract';
import type { AuditRecorder } from '../../platform/audit.ts';
import { decodeCursor, encodeCursor } from '../../platform/cursor.ts';
import type { TenantContext } from '../../platform/tenancy-context.ts';
import type { AuditRecord, AuditRepository } from './repository.ts';

const DEFAULT_LIMIT = 50;

export interface AuditDeps {
  audit: AuditRepository;
  /** Os nomes das pessoas (módulo `identity`), para mostrar quem fez cada ação. */
  userNames(ids: string[]): Promise<Map<string, string>>;
  now?: () => Date;
}

export function createAuditService(deps: AuditDeps) {
  const now = deps.now ?? (() => new Date());

  const record: AuditRecorder = async (ctx, who, entry) => {
    await deps.audit.insert({
      organizationId: ctx.organizationId,
      ...(ctx.storeId === undefined ? {} : { storeId: ctx.storeId }),
      at: now(),
      action: entry.action,
      actor: who.actor,
      target: entry.target,
      ...(entry.reason === undefined ? {} : { reason: entry.reason }),
      ...(entry.before === undefined ? {} : { before: entry.before }),
      ...(entry.after === undefined ? {} : { after: entry.after }),
      requestId: who.requestId,
    });
  };

  function toEntry(r: AuditRecord, names: Map<string, string>): AuditEntry {
    const name =
      r.actor.kind === 'user'
        ? (names.get(r.actor.id) ?? 'Pessoa removida')
        : r.actor.kind === 'device'
          ? 'Ecrã emparelhado'
          : 'Sistema';
    return {
      id: r.id,
      at: r.at.toISOString(),
      action: r.action,
      actor: { kind: r.actor.kind, id: r.actor.id, name },
      target: r.target,
      ...(r.storeId === undefined ? {} : { storeId: r.storeId }),
      ...(r.reason === undefined ? {} : { reason: r.reason }),
      ...(r.before === undefined ? {} : { before: r.before }),
      ...(r.after === undefined ? {} : { after: r.after }),
      requestId: r.requestId,
    };
  }

  return {
    record,

    /** Uma página, do mais recente para o mais antigo. */
    async page(
      ctx: TenantContext,
      cursor: string | undefined,
      limit = DEFAULT_LIMIT,
    ): Promise<AuditPage> {
      const rows = await deps.audit.page(ctx, decodeCursor(cursor), limit);
      const items = rows.slice(0, limit);
      const userIds = [
        ...new Set(items.filter((r) => r.actor.kind === 'user').map((r) => r.actor.id)),
      ];
      const names = await deps.userNames(userIds);
      const last = items.at(-1);
      return {
        items: items.map((r) => toEntry(r, names)),
        // Veio mais um do que o pedido: há página seguinte, a começar depois do último.
        ...(rows.length > limit && last
          ? { nextCursor: encodeCursor({ at: last.at, id: last.id }) }
          : {}),
      };
    },
  };
}

export type AuditService = ReturnType<typeof createAuditService>;
