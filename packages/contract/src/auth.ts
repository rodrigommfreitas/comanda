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

/** The minimum of 8 does not apply on login: a short password is just a wrong password (401). */
export const LoginBody = Type.Object(
  {
    email: Email,
    password: Type.String({ minLength: 1, maxLength: 200 }),
  },
  { additionalProperties: false },
);
export type LoginBody = Type.Static<typeof LoginBody>;

/** "I forgot my password": the response is always 202, whether the account exists or not. */
export const PasswordResetRequest = Type.Object({ email: Email }, { additionalProperties: false });
export type PasswordResetRequest = Type.Static<typeof PasswordResetRequest>;

/** The new password, with the link token (32 bytes in base64url). */
export const PasswordResetConfirm = Type.Object(
  {
    token: Type.String({ pattern: '^[A-Za-z0-9_-]{43}$' }),
    password: RegisterBody.properties.password,
  },
  { additionalProperties: false },
);
export type PasswordResetConfirm = Type.Static<typeof PasswordResetConfirm>;

/** Deleting the account asks for the password again (a stolen session is not enough). */
export const DeleteAccountBody = Type.Object(
  { password: Type.String({ minLength: 1, maxLength: 200 }) },
  { additionalProperties: false },
);
export type DeleteAccountBody = Type.Static<typeof DeleteAccountBody>;

/** The user as it leaves the API. The `passwordHash` only exists in Mongoose. */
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

/** Who I am and where I have roles. Roles are read from the database on every request. */
export const Me = Type.Object({
  user: PublicUser,
  organizations: Type.Array(OrgMembership),
  stores: Type.Array(StoreMembership),
});
export type Me = Type.Static<typeof Me>;
