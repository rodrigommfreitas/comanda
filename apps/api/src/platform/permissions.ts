import type { DeviceKind, OrgRole, StoreRole } from '@comanda/contract';

/**
 * Permissions and roles in both scopes (plan, §3). Routes ask for PERMISSIONS
 * (`requirePermission('price:edit')`), never role names, and this table is the only source.
 *
 * Derived from the plan's actor table. Role NAMES are in the contract; what each role
 * can do lives only here, on the server.
 */
export const PERMISSIONS = [
  // Organization (what belongs to the brand)
  'org:settings', // settings, store pricing policy
  'org:members', // invite and remove organization members
  'store:create',
  'catalog:edit', // products, options, images (draft)
  'price:edit', // price lists and their assignment to stores
  'menu:publish', // publish menu versions
  'report:org',
  'audit:org',
  // Store (what belongs to the operation)
  'store:settings', // opening hours, time zone, stations, target times
  'store:members',
  'device:manage', // emparelhar, renomear, revogar
  'availability:edit', // esgotar e repor
  'product:toggle', // serve a product in the store or not (only if the chain policy allows)
  'order:create',
  'order:view',
  'payment:record', // record a payment at the counter
  'order:collect', // hand over to the customer
  'order:refund', // cancel and refund (with a reason)
  'ticket:advance', // kitchen stations
  'order:ready', // montagem
  'report:store',
  'audit:store',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const STORE_MANAGER: readonly Permission[] = [
  'store:settings',
  'store:members',
  'device:manage',
  'availability:edit',
  'product:toggle',
  'order:create',
  'order:view',
  'payment:record',
  'order:collect',
  'order:refund',
  'ticket:advance',
  'order:ready',
  'report:store',
  'audit:store',
];

export const ORG_GRANTS: Readonly<Record<OrgRole, readonly Permission[]>> = {
  // The owner can do everything in the organization and acts as manager in any store.
  org_owner: PERMISSIONS,
  menu_manager: ['catalog:edit', 'price:edit', 'menu:publish'],
  analyst: ['report:org', 'report:store'],
};

export const STORE_GRANTS: Readonly<Record<StoreRole, readonly Permission[]>> = {
  // The store manager does NOT have `price:edit` or `catalog:edit` (ADR 0005).
  store_manager: STORE_MANAGER,
  cashier: ['order:create', 'order:view', 'payment:record', 'order:collect', 'availability:edit'],
  kitchen: ['order:view', 'ticket:advance', 'order:ready', 'availability:edit'],
};

/**
 * Effective permissions = those of the organization role ∪ those of the role in the resource's store.
 * A role in one store grants nothing outside it: the caller passes only that store's role.
 */
export function effectivePermissions(roles: {
  orgRole?: OrgRole | undefined;
  storeRole?: StoreRole | undefined;
}): ReadonlySet<Permission> {
  return new Set<Permission>([
    ...(roles.orgRole ? ORG_GRANTS[roles.orgRole] : []),
    ...(roles.storeRole ? STORE_GRANTS[roles.storeRole] : []),
  ]);
}

export function can(permissions: ReadonlySet<Permission>, permission: Permission): boolean {
  return permissions.has(permission);
}

/**
 * What each type of paired screen can do, in ITS store. A device is not a person: it
 * never inherits roles, and never has organization permissions.
 */
export const DEVICE_GRANTS: Readonly<Record<DeviceKind, readonly Permission[]>> = {
  kiosk: ['order:create'],
  // A station KDS only advances the tickets of ITS stations (see `stationTypeIds`).
  kds_station: ['order:view', 'ticket:advance', 'availability:edit'],
  kds_assembly: ['order:view', 'order:ready', 'availability:edit'],
  // The status board only reads numbers: access to the store is enough.
  board: [],
};
