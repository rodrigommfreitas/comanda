import { createHash, randomBytes } from 'node:crypto';

/**
 * Opaque secrets: sessions, device credentials, invites and order access. The secret goes
 * to the client (in an httpOnly cookie) and the database keeps only the SHA-256. A database
 * leak gives no usable sessions.
 *
 * SHA-256 rather than scrypt: the secret has 256 random bits, there is no dictionary to
 * attack, and it is looked up on every request (it must be fast and deterministic for the index).
 */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
