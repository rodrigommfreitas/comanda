import { Type } from 'typebox';
import { Uuid } from './common.ts';

/** Public addresses: `/[org]/[store]`. */
export const Slug = Type.String({
  minLength: 2,
  maxLength: 50,
  pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
});

export const OrgParams = Type.Object({ oid: Uuid }, { additionalProperties: false });
export type OrgParams = Type.Static<typeof OrgParams>;

export const StoreParams = Type.Object({ sid: Uuid }, { additionalProperties: false });
export type StoreParams = Type.Static<typeof StoreParams>;

export const Organization = Type.Object({
  id: Uuid,
  name: Type.String(),
  slug: Slug,
  currency: Type.String({ pattern: '^[A-Z]{3}$' }),
  /**
   * The chain policy (plan, §3): store managers may disable catalog products in THEIR
   * store (e.g. a product that store does not serve). Prices still come from the store
   * price list.
   */
  managersCanDisableProducts: Type.Boolean(),
  createdAt: Type.String({ format: 'date-time' }),
});
export type Organization = Type.Static<typeof Organization>;

/** The owner changes the name or the store policy (the slug does not change). */
export const UpdateOrganization = Type.Partial(
  Type.Object({
    name: Type.String({ minLength: 1, maxLength: 100 }),
    managersCanDisableProducts: Type.Boolean(),
  }),
  { additionalProperties: false, minProperties: 1 },
);
export type UpdateOrganization = Type.Static<typeof UpdateOrganization>;

export const CreateOrganization = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 100 }),
    slug: Slug,
  },
  { additionalProperties: false },
);
export type CreateOrganization = Type.Static<typeof CreateOrganization>;

/** Daily number prefix (A-042). */
const OrderPrefix = Type.String({ pattern: '^[A-Z]$' });

/** IANA time zone ("Europe/Lisbon"). Whether it really exists is checked on the server (422). */
const TimeZone = Type.String({ minLength: 1, maxLength: 64 });

const storeWritable = {
  name: Type.String({ minLength: 1, maxLength: 100 }),
  timezone: TimeZone,
  orderPrefix: OrderPrefix,
};

export const Store = Type.Object({
  id: Uuid,
  organizationId: Uuid,
  slug: Slug,
  ...storeWritable,
  /** The store price list; without it, the store has no menu yet. */
  priceListId: Type.Optional(Uuid),
  createdAt: Type.String({ format: 'date-time' }),
});
export type Store = Type.Static<typeof Store>;

export const CreateStore = Type.Object(
  {
    slug: Slug,
    name: storeWritable.name,
    timezone: Type.Optional(TimeZone),
    orderPrefix: Type.Optional(OrderPrefix),
  },
  { additionalProperties: false },
);
export type CreateStore = Type.Static<typeof CreateStore>;

/** The slug does not change: it is part of addresses already printed and shared. */
export const UpdateStore = Type.Partial(Type.Object(storeWritable), {
  additionalProperties: false,
  minProperties: 1,
});
export type UpdateStore = Type.Static<typeof UpdateStore>;

export const StoreList = Type.Object({ items: Type.Array(Store) });
export type StoreList = Type.Static<typeof StoreList>;
