import { Type } from 'typebox';
import { Uuid } from './common.ts';
import { OrgRole, StoreRole } from './roles.ts';

// ------------------------------------------------------------------ convites

/**
 * An invite (plan, §3): a single-use link, valid for 72 h, that grants a role in an
 * organization or a store. It is bound to the invited email: only the account with that
 * email can accept it.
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

/** The response to the inviter: the link goes out ONCE (only the hash stays in the database). */
export const InviteCreated = Type.Object({
  id: Uuid,
  /** Relative path to send to the person: `/invite/<token>`. */
  path: Type.String(),
  email: Type.String(),
  role: Type.Union([OrgRole, StoreRole]),
  expiresAt: Type.String({ format: 'date-time' }),
});
export type InviteCreated = Type.Static<typeof InviteCreated>;

/** The invite token: 32 random bytes in base64url. */
export const InviteParams = Type.Object(
  { token: Type.String({ pattern: '^[A-Za-z0-9_-]{43}$' }) },
  { additionalProperties: false },
);
export type InviteParams = Type.Static<typeof InviteParams>;

/** What the link holder sees before accepting (never the invited email). */
export const InviteSummary = Type.Object({
  organizationName: Type.String(),
  /** Only on store invites. */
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

// ------------------------------------------------------------------ sessions

/** One of the person's own open sessions (session management). */
export const SessionInfo = Type.Object({
  id: Uuid,
  createdAt: Type.String({ format: 'date-time' }),
  userAgent: Type.Optional(Type.String()),
  /** This browser's session. */
  current: Type.Boolean(),
});
export type SessionInfo = Type.Static<typeof SessionInfo>;

export const SessionList = Type.Object({ items: Type.Array(SessionInfo) });
export type SessionList = Type.Static<typeof SessionList>;

export const SessionParams = Type.Object({ id: Uuid }, { additionalProperties: false });
export type SessionParams = Type.Static<typeof SessionParams>;
