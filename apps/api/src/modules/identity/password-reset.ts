import { inTransaction } from '../../platform/db/mongo.ts';
import { gone } from '../../platform/errors.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import {
  generateToken,
  hashPassword,
  hashToken,
  principalRevoked,
  PRINCIPALS_CHANNEL,
  sessionKey,
} from '../../platform/identity/index.ts';
import type { Mailer } from '../../platform/mail/index.ts';
import type { PasswordResetRepository, SessionRepository, UserRepository } from './repository.ts';

/** A reset link is valid for 30 minutes (short: it gives access to the account). */
export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Password reset, in two steps:
 *
 * 1. `request(email)`: if the account exists, creates a token (32 bytes, only its SHA-256 in
 *    the database, like invites) and sends the link. The ROUTE answers 202 without waiting,
 *    whether the account exists or not: neither the response nor its timing reveal which emails exist.
 * 2. `confirm(token, password)`: spends the token (single use, atomic), changes the hash and
 *    ends ALL sessions, all in the same transaction. Whoever stole a session loses it.
 *
 * The link carries the token in the FRAGMENT (`#token=`), not in the query: the browser never
 * sends the fragment to the server, so it stays out of the Caddy and API logs and the `Referer`.
 */
export function createPasswordReset(deps: {
  users: UserRepository;
  sessions: SessionRepository;
  resets: PasswordResetRepository;
  mailer: Mailer;
  bus: EventBus;
  /** `PUBLIC_URL` from the configuration, never the request `Host`. */
  publicUrl: string;
  log: (message: string, data: object) => void;
  now?: () => Date;
}) {
  const { users, sessions, resets, mailer, bus, publicUrl, log } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    async request(email: string): Promise<void> {
      const user = await users.findByEmail(normalizeEmail(email));
      if (!user) return; // nothing to do, and the client never knows
      const token = generateToken();
      await resets.replace({
        tokenHash: hashToken(token),
        userId: user.id,
        expiresAt: new Date(now().getTime() + PASSWORD_RESET_TTL_MS),
      });
      await mailer.send({
        to: user.email,
        subject: 'Recuperar a palavra-passe do Comanda',
        text: [
          `Olá, ${user.name}.`,
          '',
          'Para escolher uma nova palavra-passe, abra este link. Vale 30 minutos e só pode ser usado uma vez:',
          '',
          `${publicUrl}/reset-password#token=${token}`,
          '',
          'Se não foi você que pediu, ignore este email: a sua palavra-passe não muda.',
        ].join('\n'),
      });
    },

    async confirm(token: string, password: string): Promise<void> {
      // scrypt is slow on purpose: outside the transaction, to keep it short.
      const passwordHash = await hashPassword(password);
      const { userId, ended } = await inTransaction(async () => {
        const id = await resets.consume(hashToken(token), now());
        // Unknown, already used or expired: the same response (the link is no longer valid).
        if (!id) throw gone('Este link já não é válido. Peça um novo.');
        await users.setPasswordHash(id, passwordHash);
        return { userId: id, ended: await sessions.deleteAllForUser(id) };
      });

      // After the commit: close those sessions' real-time connections, and notify the person
      // (if it was not them, they find out, and can recover the account again).
      for (const id of ended)
        await bus.publish(PRINCIPALS_CHANNEL, principalRevoked(sessionKey(id)));
      // The password HAS changed: a failure in the notice goes to the log, not a 500.
      const user = await users.findById(userId);
      if (user) {
        await mailer
          .send({
            to: user.email,
            subject: 'A sua palavra-passe do Comanda foi alterada',
            text: [
              `Olá, ${user.name}.`,
              '',
              'A palavra-passe da sua conta acabou de ser alterada, e todas as sessões abertas foram terminadas.',
              '',
              `Se não foi você, peça já uma nova: ${publicUrl}/forgot-password`,
            ].join('\n'),
          })
          .catch((error: unknown) => log('aviso de palavra-passe alterada não enviado', { error }));
      }
    },
  };
}

export type PasswordReset = ReturnType<typeof createPasswordReset>;
