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
   * The products of the active menu this store can serve (with a price in its list), with
   * the disabled ones (`catalog` module). `null`: the store has no menu yet.
   */
  menuProducts(storeId: string): Promise<ReadonlyMap<string, string> | null>;
  /** The chain policy: may managers disable products? (`tenancy` module) */
  managersCanDisableProducts(ctx: TenantContext): Promise<boolean>;
  audit: AuditRecorder;
  bus: EventBus;
}

export function createAvailabilityService(deps: AvailabilityDeps) {
  const { availability, bus } = deps;

  /**
   * Enabling and disabling: the permission (`product:toggle`, the manager's) AND the chain policy.
   * Whoever has ORGANIZATION permissions (the owner) does not depend on the policy: they set it.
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

  /** The store's online menu and kiosks read the menu again. */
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
    /** For `catalog` (the menu and order prices): sold out, disabled and the version. */
    snapshot(ctx: StoreContext): Promise<AvailabilitySnapshot> {
      return availability.get(ctx);
    },

    async list(ctx: StoreContext, permissions: ReadonlySet<Permission>) {
      return view(ctx, await availability.get(ctx), permissions);
    },

    /** Marking sold out or restocking: the store's online menu and kiosks update live. */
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
     * The store starts or stops serving a catalog product (plan, §3). It is audited in the
     * same transaction. The price does not change: it always comes from the store price list.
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
      // Only after the commit: never announce what was not kept.
      await announce(ctx, productId, snapshot);
      return view(ctx, snapshot, permissions);
    },
  };
}

export type AvailabilityService = ReturnType<typeof createAvailabilityService>;
