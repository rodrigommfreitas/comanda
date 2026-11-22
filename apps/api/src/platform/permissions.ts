/**
 * Permissões e papéis nos dois âmbitos (plano, §3). As rotas pedem PERMISSÕES
 * (`requirePermission('price:edit')`), nunca nomes de papéis, e esta tabela é a única fonte.
 *
 * RASCUNHO derivado da tabela de atores do plano: rever a dois antes da fase de identidade.
 */
export const PERMISSIONS = [
  // Organização (o que é da marca)
  'org:settings', // definições, política de preços das lojas
  'org:members', // convidar e remover membros da organização
  'store:create',
  'catalog:edit', // produtos, opções, fotos (rascunho)
  'price:edit', // tabelas de preços e atribuição às lojas
  'menu:publish', // publicar versões do menu
  'report:org',
  'audit:org',
  // Loja (o que é da operação)
  'store:settings', // horário, fuso, posições, tempos-alvo
  'store:members',
  'device:manage', // emparelhar, renomear, revogar
  'availability:edit', // esgotar e repor
  'order:create',
  'order:view',
  'payment:record', // registar pagamento na caixa
  'order:collect', // entregar ao cliente
  'order:refund', // anular e reembolsar (com motivo)
  'ticket:advance', // posições da cozinha
  'order:ready', // montagem
  'report:store',
  'audit:store',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type OrgRole = 'org_owner' | 'menu_manager' | 'analyst';
export type StoreRole = 'store_manager' | 'cashier' | 'kitchen';

const STORE_MANAGER: readonly Permission[] = [
  'store:settings',
  'store:members',
  'device:manage',
  'availability:edit',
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
  // O dono pode tudo na organização e age como gerente em qualquer loja.
  org_owner: PERMISSIONS,
  menu_manager: ['catalog:edit', 'price:edit', 'menu:publish'],
  analyst: ['report:org', 'report:store'],
};

export const STORE_GRANTS: Readonly<Record<StoreRole, readonly Permission[]>> = {
  // O gerente de loja NÃO tem `price:edit` nem `catalog:edit` (ADR 0005).
  store_manager: STORE_MANAGER,
  cashier: ['order:create', 'order:view', 'payment:record', 'order:collect', 'availability:edit'],
  kitchen: ['order:view', 'ticket:advance', 'order:ready', 'availability:edit'],
};

/**
 * Permissões efetivas = as do papel na organização ∪ as do papel na loja do recurso.
 * Um papel numa loja não dá nada fora dela: quem chama passa só o papel dessa loja.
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
