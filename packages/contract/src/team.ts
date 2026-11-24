import { Type } from 'typebox';
import { Uuid } from './common.ts';
import { OrgRole, StoreRole } from './roles.ts';

// ------------------------------------------------------------------ convites

/**
 * Um convite (plano, §3): uma ligação de uso único, com prazo de 72 h, que dá um papel
 * numa organização ou numa loja. Fica preso ao email convidado: só a conta com esse email
 * o aceita.
 */
const inviteBody = { email: Type.String({ format: 'email', maxLength: 254 }) };

export const CreateOrgInvite = Type.Object(
  { ...inviteBody, role: OrgRole },
  { additionalProperties: false },
);
export type CreateOrgInvite = Type.Static<typeof CreateOrgInvite>;

export const CreateStoreInvite = Type.Object(
  { ...inviteBody, role: StoreRole },
  { additionalProperties: false },
);
export type CreateStoreInvite = Type.Static<typeof CreateStoreInvite>;

/** A resposta a quem convida: a ligação vai UMA vez (na base de dados fica só o hash). */
export const InviteCreated = Type.Object({
  id: Uuid,
  /** Caminho relativo a enviar à pessoa: `/invite/<token>`. */
  path: Type.String(),
  email: Type.String(),
  role: Type.Union([OrgRole, StoreRole]),
  expiresAt: Type.String({ format: 'date-time' }),
});
export type InviteCreated = Type.Static<typeof InviteCreated>;

/** O token do convite: 32 bytes aleatórios em base64url. */
export const InviteParams = Type.Object(
  { token: Type.String({ pattern: '^[A-Za-z0-9_-]{43}$' }) },
  { additionalProperties: false },
);
export type InviteParams = Type.Static<typeof InviteParams>;

/** O que quem tem a ligação vê antes de aceitar (nunca o email convidado). */
export const InviteSummary = Type.Object({
  organizationName: Type.String(),
  /** Só nos convites para uma loja. */
  storeName: Type.Optional(Type.String()),
  role: Type.Union([OrgRole, StoreRole]),
  expiresAt: Type.String({ format: 'date-time' }),
});
export type InviteSummary = Type.Static<typeof InviteSummary>;

// ------------------------------------------------------------------ membros

export const Member = Type.Object({
  userId: Uuid,
  name: Type.String(),
  email: Type.String(),
  role: Type.Union([OrgRole, StoreRole]),
});
export type Member = Type.Static<typeof Member>;

export const MemberList = Type.Object({ items: Type.Array(Member) });
export type MemberList = Type.Static<typeof MemberList>;

export const OrgMemberParams = Type.Object(
  { oid: Uuid, uid: Uuid },
  { additionalProperties: false },
);
export type OrgMemberParams = Type.Static<typeof OrgMemberParams>;

export const StoreMemberParams = Type.Object(
  { sid: Uuid, uid: Uuid },
  { additionalProperties: false },
);
export type StoreMemberParams = Type.Static<typeof StoreMemberParams>;

// ------------------------------------------------------------------ sessões

/** Uma sessão aberta da própria pessoa (gestão de sessões). */
export const SessionInfo = Type.Object({
  id: Uuid,
  createdAt: Type.String({ format: 'date-time' }),
  userAgent: Type.Optional(Type.String()),
  /** A sessão deste browser. */
  current: Type.Boolean(),
});
export type SessionInfo = Type.Static<typeof SessionInfo>;

export const SessionList = Type.Object({ items: Type.Array(SessionInfo) });
export type SessionList = Type.Static<typeof SessionList>;

export const SessionParams = Type.Object({ id: Uuid }, { additionalProperties: false });
export type SessionParams = Type.Static<typeof SessionParams>;
