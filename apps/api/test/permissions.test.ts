import { describe, expect, it } from 'vitest';
import { can, effectivePermissions } from '../src/platform/permissions.ts';

describe('permissões efetivas', () => {
  it('o gerente de loja não altera preços nem o catálogo', () => {
    const perms = effectivePermissions({ storeRole: 'store_manager' });
    expect(can(perms, 'price:edit')).toBe(false);
    expect(can(perms, 'catalog:edit')).toBe(false);
    expect(can(perms, 'order:refund')).toBe(true);
  });

  it('o dono da organização age como gerente em qualquer loja', () => {
    const perms = effectivePermissions({ orgRole: 'org_owner' });
    expect(can(perms, 'order:refund')).toBe(true);
    expect(can(perms, 'price:edit')).toBe(true);
  });

  it('une o papel da organização com o da loja', () => {
    const perms = effectivePermissions({ orgRole: 'analyst', storeRole: 'cashier' });
    expect(can(perms, 'report:org')).toBe(true);
    expect(can(perms, 'payment:record')).toBe(true);
    expect(can(perms, 'order:refund')).toBe(false);
  });

  it('sem papéis, sem permissões', () => {
    expect(effectivePermissions({}).size).toBe(0);
  });
});
