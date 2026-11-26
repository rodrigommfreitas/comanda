import { Type } from 'typebox';
import { Uuid } from './common.ts';

/** Endereços públicos: `/[org]/[loja]`. */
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
   * A política da cadeia (plano, §3): os gerentes de loja podem desativar produtos do
   * catálogo na SUA loja (ex.: um produto que essa loja não serve). Os preços continuam a
   * vir da tabela da loja.
   */
  managersCanDisableProducts: Type.Boolean(),
  createdAt: Type.String({ format: 'date-time' }),
});
export type Organization = Type.Static<typeof Organization>;

/** O dono muda o nome ou a política das lojas (o slug não muda). */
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

/** Prefixo dos números do dia (A-042). */
const OrderPrefix = Type.String({ pattern: '^[A-Z]$' });

/** Fuso IANA ("Europe/Lisbon"). Se existe mesmo, é verificado no servidor (422). */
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
  /** A tabela de preços da loja; sem ela, a loja ainda não tem menu. */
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

/** O slug não muda: faz parte de endereços já impressos e partilhados. */
export const UpdateStore = Type.Partial(Type.Object(storeWritable), {
  additionalProperties: false,
  minProperties: 1,
});
export type UpdateStore = Type.Static<typeof UpdateStore>;

export const StoreList = Type.Object({ items: Type.Array(Store) });
export type StoreList = Type.Static<typeof StoreList>;
