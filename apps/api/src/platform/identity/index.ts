export type { Access, AccessResolver, Door, Principal } from './principal.ts';
export { accessOf, createGuards, principalOf, type Guards, type Scope } from './guards.ts';
export { dummyPasswordHash, hashPassword, verifyPassword } from './password.ts';
export { registerIdentity, registerOriginCheck } from './plugin.ts';
export { generateToken, hashToken } from './tokens.ts';
