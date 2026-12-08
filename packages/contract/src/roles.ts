import { Type } from 'typebox';

/**
 * Roles in both scopes (plan, §3). Declared here because the frontend also shows them;
 * what each role CAN do lives only on the server (`platform/permissions.ts`).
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
