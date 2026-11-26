import type { ProductAvailabilityEvent, StoreAvailability } from '@comanda/contract';
import type { AuditContext, AuditRecorder } from '../../platform/audit.ts';
import { inTransaction } from '../../platform/db/mongo.ts';
import { forbidden, notFound } from '../../platform/errors.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import { can, type Permission } from '../../platform/permissions.ts';
import type { StoreContext, TenantContext } from '../../platform/tenancy-context.ts';
import type { AvailabilityRepository, AvailabilitySnapshot } from './repository.ts';

export interface AvailabilityDeps {
  availability: AvailabilityRepository;
  /**
   * Os produtos do menu em vigor que esta loja pode servir (com preço na sua tabela), com
   * os desativados (módulo `catalog`). `null`: a loja ainda não tem menu.
   */
  menuProducts(storeId: string): Promise<ReadonlyMap<string, string> | null>;
  /** A política da cadeia: os gerentes podem desativar produtos? (módulo `tenancy`) */
  managersCanDisableProducts(ctx: TenantContext): Promise<boolean>;
  audit: AuditRecorder;
  bus: EventBus;
}

export function createAvailabilityService(deps: AvailabilityDeps) {
  const { availability, bus } = deps;

  /**
   * Ativar e desativar: a permissão (`product:toggle`, do gerente) E a política da cadeia.
   * Quem tem permissões de ORGANIZAÇÃO (o dono) não depende da política: é ele que a faz.
   */
  async function canToggle(ctx: StoreContext, permissions: ReadonlySet<Permission>) {
    if (!can(permissions, 'product:toggle')) return false;
    if (can(permissions, 'org:settings')) return true;
    return deps.managersCanDisableProducts(ctx);
  }

  async function onMenu(ctx: StoreContext, productId: string): Promise<string> {
    const name = (await deps.menuProducts(ctx.storeId))?.get(productId);
    if (name === undefined) throw notFound('Produto fora do menu desta loja');
    return name;
  }

  async function view(
    ctx: StoreContext,
    snapshot: AvailabilitySnapshot,
    permissions: ReadonlySet<Permission>,
  ): Promise<StoreAvailability> {
    const products = [...((await deps.menuProducts(ctx.storeId)) ?? new Map<string, string>())]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt'));
    return {
      soldOut: [...snapshot.soldOut],
      disabled: [...snapshot.disabled],
      products,
      canToggle: await canToggle(ctx, permissions),
    };
  }

  /** O menu online e os quiosques da loja voltam a ler o menu. */
  async function announce(ctx: StoreContext, productId: string, snapshot: AvailabilitySnapshot) {
    const event: ProductAvailabilityEvent = {
      type: 'product.availability',
      payload: {
        productId,
        soldOut: snapshot.soldOut.has(productId),
        enabled: !snapshot.disabled.has(productId),
      },
    };
    await bus.publish(`menu:${ctx.storeId}`, event);
  }

  return {
    /** Para o `catalog` (menu e preços do pedido): esgotados, desativados e a versão. */
    snapshot(ctx: StoreContext): Promise<AvailabilitySnapshot> {
      return availability.get(ctx);
    },

    async list(ctx: StoreContext, permissions: ReadonlySet<Permission>) {
      return view(ctx, await availability.get(ctx), permissions);
    },

    /** Esgotar ou repor: o menu online e os quiosques da loja atualizam-se em direto. */
    async set(
      ctx: StoreContext,
      permissions: ReadonlySet<Permission>,
      productId: string,
      soldOut: boolean,
    ): Promise<StoreAvailability> {
      await onMenu(ctx, productId);
      const snapshot = await availability.set(ctx, productId, soldOut);
      await announce(ctx, productId, snapshot);
      return view(ctx, snapshot, permissions);
    },

    /**
     * A loja passa a servir, ou deixa de servir, um produto do catálogo (plano, §3). Fica na
     * auditoria, na mesma transação. O preço não muda: vem sempre da tabela da loja.
     */
    async setEnabled(
      ctx: StoreContext,
      who: AuditContext,
      permissions: ReadonlySet<Permission>,
      productId: string,
      enabled: boolean,
    ): Promise<StoreAvailability> {
      if (!(await canToggle(ctx, permissions))) {
        throw forbidden('A política da cadeia não deixa os gerentes desativarem produtos');
      }
      const name = await onMenu(ctx, productId);
      const snapshot = await inTransaction(async () => {
        const before = await availability.get(ctx);
        const after = await availability.setEnabled(ctx, productId, enabled);
        await deps.audit(ctx, who, {
          action: 'product.enabled',
          target: { type: 'product', id: productId, label: name },
          before: { enabled: !before.disabled.has(productId) },
          after: { enabled },
        });
        return after;
      });
      // Só depois do commit: nunca se anuncia o que não ficou.
      await announce(ctx, productId, snapshot);
      return view(ctx, snapshot, permissions);
    },
  };
}

export type AvailabilityService = ReturnType<typeof createAvailabilityService>;
