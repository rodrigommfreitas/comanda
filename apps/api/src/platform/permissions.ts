import type { DeviceKind, OrgRole, StoreRole } from '@comanda/contract';

/**
 * Permissões e papéis nos dois âmbitos (plano, §3). As rotas pedem PERMISSÕES
 * (`requirePermission('price:edit')`), nunca nomes de papéis, e esta tabela é a única fonte.
 *
 * Derivado da tabela de atores do plano. Os NOMES dos papéis estão no contrato; o que
 * cada papel pode fazer está só aqui, no servidor.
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
  'product:toggle', // servir ou não um produto na loja (só se a política da cadeia deixar)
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

/**
 * O que cada tipo de ecrã emparelhado pode fazer, na SUA loja. Um dispositivo não é uma
 * pessoa: nunca herda papéis, e nunca tem permissões de organização.
 */
export const DEVICE_GRANTS: Readonly<Record<DeviceKind, readonly Permission[]>> = {
  kiosk: ['order:create'],
  // Um KDS de posição avança só os tickets das SUAS posições (ver `stationTypeIds`).
  kds_station: ['order:view', 'ticket:advance', 'availability:edit'],
  kds_assembly: ['order:view', 'order:ready', 'availability:edit'],
  // O ecrã de estado só lê números: basta ter acesso à loja.
  board: [],
};
