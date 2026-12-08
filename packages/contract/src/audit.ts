import { Type } from 'typebox';
import { Uuid } from './common.ts';

/**
 * The sensitive actions recorded in the audit log (plan, §6 and §7). A closed list: a new
 * action must be declared here, and TypeScript forces it to be handled.
 */
export const AuditAction = Type.Union([
  Type.Literal('price.update'), // a product's prices
  Type.Literal('store.price_list'), // a store's price list
  Type.Literal('menu.publish'), // with `effectiveFrom`: now or scheduled
  Type.Literal('menu.cancel'), // cancelled a scheduled version
  Type.Literal('menu.restore'), // restored an old version (a copy, active now)
  Type.Literal('menu.activate'), // the worker activated a scheduled version
  Type.Literal('product.image'), // set, replace or remove a product image
  Type.Literal('product.enabled'), // a store started or stopped serving a product
  Type.Literal('org.settings'), // organization name or policy
  Type.Literal('device.approve'),
  Type.Literal('device.revoke'),
  Type.Literal('payment.counter'), // payment recorded at the counter
  Type.Literal('order.cancel'),
  Type.Literal('order.refund'),
  Type.Literal('member.invite'),
  Type.Literal('member.join'), // accepted an invite
  Type.Literal('member.remove'),
]);
export type AuditAction = Type.Static<typeof AuditAction>;

export const AuditActorKind = Type.Union([
  Type.Literal('user'),
  Type.Literal('device'),
  // The system itself (e.g. refunding a payment that arrived after expiry).
  Type.Literal('system'),
]);

export const AuditEntry = Type.Object({
  id: Uuid,
  at: Type.String({ format: 'date-time' }),
  action: AuditAction,
  actor: Type.Object({
    kind: AuditActorKind,
    id: Type.String(),
    /** The name, resolved when read (the record only keeps the id). */
    name: Type.String(),
  }),
  target: Type.Object({
    type: Type.String(),
    id: Type.String(),
    /** E.g. the order number or the product name. */
    label: Type.Optional(Type.String()),
  }),
  storeId: Type.Optional(Uuid),
  reason: Type.Optional(Type.String()),
  /** The state before and after: a snapshot of what changed, as JSON. */
  before: Type.Optional(Type.Unknown()),
  after: Type.Optional(Type.Unknown()),
  /** The same `requestId` as in the logs and the `ApiError`: links the record to the HTTP request. */
  requestId: Type.String(),
});
export type AuditEntry = Type.Static<typeof AuditEntry>;

/** Cursor pagination (not `skip`, which gets slower with every page). */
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
  /** Absent on the last page. */
  nextCursor: Type.Optional(Type.String()),
});
export type AuditPage = Type.Static<typeof AuditPage>;
