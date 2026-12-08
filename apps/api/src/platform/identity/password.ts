import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * Passwords with scrypt (only `node:crypto`, lab 06): a per-user salt, a high cost and
 * constant-time comparison. Stored format: `scrypt$<salt hex>$<key hex>`.
 */
const KEY_LENGTH = 64;
// N=2^17, r=8 → 128 × N × r = 128 MiB of memory: above Node's default limit.
const COST: ScryptOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

function derive(plain: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(plain, salt, KEY_LENGTH, COST, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(plain, salt);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const [algorithm, saltHex, keyHex] = stored.split('$');
  if (algorithm !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  if (expected.length !== KEY_LENGTH) return false;
  const actual = await derive(plain, Buffer.from(saltHex, 'hex'));
  // timingSafeEqual throws if the lengths differ: checked above.
  return timingSafeEqual(actual, expected);
}

let dummyHash: Promise<string> | undefined;

/**
 * A hash to compare against when the email does not exist: login takes the same time
 * and does not reveal which emails are registered.
 */
export function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword('palavra-passe-que-nunca-ninguem-usa');
  return dummyHash;
}
