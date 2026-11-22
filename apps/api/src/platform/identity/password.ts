import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * Palavras-passe com scrypt (só `node:crypto`, lab 06): salt por utilizador, custo alto e
 * comparação em tempo constante. Formato guardado: `scrypt$<salt hex>$<chave hex>`.
 */
const KEY_LENGTH = 64;
// N=2^17, r=8 → 128 × N × r = 128 MiB de memória: acima do limite por omissão do Node.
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
  // timingSafeEqual lança se os tamanhos forem diferentes: verificado acima.
  return timingSafeEqual(actual, expected);
}

let dummyHash: Promise<string> | undefined;

/**
 * Um hash para comparar quando o email não existe: o login demora o mesmo tempo
 * e não revela que emails estão registados.
 */
export function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword('palavra-passe-que-nunca-ninguem-usa');
  return dummyHash;
}
