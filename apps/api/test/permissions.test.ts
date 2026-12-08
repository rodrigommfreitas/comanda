import { describe, expect, it } from 'vitest';
import { can, effectivePermissions } from '../src/platform/permissions.ts';

describe('effective permissions', () => {
  it('denies a store manager price and catalog edits', () => {
    const perms = effectivePermissions({ storeRole: 'store_manager' });
    expect(can(perms, 'price:edit')).toBe(false);
    expect(can(perms, 'catalog:edit')).toBe(false);
    expect(can(perms, 'order:refund')).toBe(true);
  });

  it('lets the organization owner act as manager in any store', () => {
    const perms = effectivePermissions({ orgRole: 'org_owner' });
    expect(can(perms, 'order:refund')).toBe(true);
    expect(can(perms, 'price:edit')).toBe(true);
  });

  it('merges the organization role with the store role', () => {
    const perms = effectivePermissions({ orgRole: 'analyst', storeRole: 'cashier' });
    expect(can(perms, 'report:org')).toBe(true);
    expect(can(perms, 'payment:record')).toBe(true);
    expect(can(perms, 'order:refund')).toBe(false);
  });

  it('grants nothing when there are no roles', () => {
    expect(effectivePermissions({}).size).toBe(0);
  });
});
