import { Type } from 'typebox';

/**
 * Papéis nos dois âmbitos (plano, §3). Declarados aqui porque o frontend também os mostra;
 * o que cada papel PODE fazer está só no servidor (`platform/permissions.ts`).
 */
export const OrgRole = Type.Union([
  Type.Literal('org_owner'),
  Type.Literal('menu_manager'),
  Type.Literal('analyst'),
]);
export type OrgRole = Type.Static<typeof OrgRole>;

export const StoreRole = Type.Union([
  Type.Literal('store_manager'),
  Type.Literal('cashier'),
  Type.Literal('kitchen'),
]);
export type StoreRole = Type.Static<typeof StoreRole>;
