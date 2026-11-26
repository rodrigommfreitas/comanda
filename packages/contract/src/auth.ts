import { Type } from 'typebox';
import { Uuid } from './common.ts';
import { OrgRole, StoreRole } from './roles.ts';

const Email = Type.String({ format: 'email', maxLength: 254 });

export const RegisterBody = Type.Object(
  {
    email: Email,
    password: Type.String({ minLength: 8, maxLength: 200 }),
    name: Type.String({ minLength: 1, maxLength: 100 }),
  },
  { additionalProperties: false },
);
export type RegisterBody = Type.Static<typeof RegisterBody>;

/** No login não se aplica o mínimo de 8: uma palavra-passe curta é só uma palavra-passe errada (401). */
export const LoginBody = Type.Object(
  {
    email: Email,
    password: Type.String({ minLength: 1, maxLength: 200 }),
  },
  { additionalProperties: false },
);
export type LoginBody = Type.Static<typeof LoginBody>;

/** "Esqueci-me da palavra-passe": a resposta é sempre 202, exista a conta ou não. */
export const PasswordResetRequest = Type.Object({ email: Email }, { additionalProperties: false });
export type PasswordResetRequest = Type.Static<typeof PasswordResetRequest>;

/** A nova palavra-passe, com o token do link (32 bytes em base64url). */
export const PasswordResetConfirm = Type.Object(
  {
    token: Type.String({ pattern: '^[A-Za-z0-9_-]{43}$' }),
    password: RegisterBody.properties.password,
  },
  { additionalProperties: false },
);
export type PasswordResetConfirm = Type.Static<typeof PasswordResetConfirm>;

/** Apagar a conta pede a palavra-passe outra vez (uma sessão roubada não chega). */
export const DeleteAccountBody = Type.Object(
  { password: Type.String({ minLength: 1, maxLength: 200 }) },
  { additionalProperties: false },
);
export type DeleteAccountBody = Type.Static<typeof DeleteAccountBody>;

/** O utilizador como sai da API. O `passwordHash` existe só no Mongoose. */
export const PublicUser = Type.Object({
  id: Uuid,
  email: Type.String(),
  name: Type.String(),
  createdAt: Type.String({ format: 'date-time' }),
});
export type PublicUser = Type.Static<typeof PublicUser>;

export const OrgMembership = Type.Object({
  id: Uuid,
  name: Type.String(),
  slug: Type.String(),
  role: OrgRole,
});
export type OrgMembership = Type.Static<typeof OrgMembership>;

export const StoreMembership = Type.Object({
  id: Uuid,
  organizationId: Uuid,
  name: Type.String(),
  slug: Type.String(),
  role: StoreRole,
});
export type StoreMembership = Type.Static<typeof StoreMembership>;

/** Quem sou e onde tenho papéis. Os papéis são lidos da base de dados em cada pedido. */
export const Me = Type.Object({
  user: PublicUser,
  organizations: Type.Array(OrgMembership),
  stores: Type.Array(StoreMembership),
});
export type Me = Type.Static<typeof Me>;
