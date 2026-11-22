import { createHash, randomBytes } from 'node:crypto';

/**
 * Segredos opacos: sessões e, mais tarde, credenciais de dispositivo, convites e acesso
 * ao pedido. O segredo vai para o cliente (num cookie httpOnly) e a base de dados guarda
 * só o SHA-256. Uma fuga da base de dados não dá sessões utilizáveis.
 *
 * SHA-256 e não scrypt: o segredo tem 256 bits aleatórios, não há dicionário a atacar,
 * e é procurado em cada pedido (tem de ser rápido e determinístico para o índice).
 */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
