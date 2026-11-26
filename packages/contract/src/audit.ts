import { Type } from 'typebox';
import { Uuid } from './common.ts';

/**
 * As ações sensíveis que ficam no registo de auditoria (plano, §6 e §7). Uma lista
 * fechada: uma ação nova tem de ser declarada aqui, e o TypeScript obriga a tratá-la.
 */
export const AuditAction = Type.Union([
  Type.Literal('price.update'), // preços de um produto
  Type.Literal('store.price_list'), // a tabela de preços de uma loja
  Type.Literal('menu.publish'), // com `effectiveFrom`: agora ou agendada
  Type.Literal('menu.cancel'), // cancelou uma versão agendada
  Type.Literal('menu.restore'), // repôs uma versão antiga (uma cópia, em vigor já)
  Type.Literal('menu.activate'), // o worker pôs em vigor uma versão agendada
  Type.Literal('product.image'), // pôr, trocar ou tirar a foto de um produto
  Type.Literal('product.enabled'), // uma loja passou a servir, ou deixou de servir, um produto
  Type.Literal('org.settings'), // nome ou política da organização
  Type.Literal('device.approve'),
  Type.Literal('device.revoke'),
  Type.Literal('payment.counter'), // pagamento registado na caixa
  Type.Literal('order.cancel'),
  Type.Literal('order.refund'),
  Type.Literal('member.invite'),
  Type.Literal('member.join'), // aceitou um convite
  Type.Literal('member.remove'),
]);
export type AuditAction = Type.Static<typeof AuditAction>;

export const AuditActorKind = Type.Union([
  Type.Literal('user'),
  Type.Literal('device'),
  // O próprio sistema (ex.: o reembolso de um pagamento que chegou depois de expirar).
  Type.Literal('system'),
]);

export const AuditEntry = Type.Object({
  id: Uuid,
  at: Type.String({ format: 'date-time' }),
  action: AuditAction,
  actor: Type.Object({
    kind: AuditActorKind,
    id: Type.String(),
    /** O nome, resolvido na leitura (o registo guarda só o id). */
    name: Type.String(),
  }),
  target: Type.Object({
    type: Type.String(),
    id: Type.String(),
    /** Ex.: o número do pedido ou o nome do produto. */
    label: Type.Optional(Type.String()),
  }),
  storeId: Type.Optional(Uuid),
  reason: Type.Optional(Type.String()),
  /** O estado antes e depois: uma fotografia do que mudou, em JSON. */
  before: Type.Optional(Type.Unknown()),
  after: Type.Optional(Type.Unknown()),
  /** O mesmo `requestId` dos logs e do `ApiError`: liga o registo ao pedido HTTP. */
  requestId: Type.String(),
});
export type AuditEntry = Type.Static<typeof AuditEntry>;

/** Paginação por cursor (e não por `skip`, que fica mais lento a cada página). */
export const PageQuery = Type.Object(
  {
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  },
  { additionalProperties: false },
);
export type PageQuery = Type.Static<typeof PageQuery>;

export const AuditPage = Type.Object({
  items: Type.Array(AuditEntry),
  /** Ausente na última página. */
  nextCursor: Type.Optional(Type.String()),
});
export type AuditPage = Type.Static<typeof AuditPage>;
