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

/** Um link de recuperação vale 30 minutos (curto: dá acesso à conta). */
export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Recuperar a palavra-passe, em dois passos:
 *
 * 1. `request(email)`: se a conta existir, cria um token (32 bytes, só o SHA-256 na base
 *    de dados, como os convites) e envia o link. A ROTA responde 202 sem esperar por isto,
 *    exista a conta ou não: nem a resposta nem o tempo dela dizem que emails existem.
 * 2. `confirm(token, password)`: gasta o token (uso único, atómico), muda o hash e termina
 *    TODAS as sessões, tudo na mesma transação. Quem tinha roubado uma sessão perde-a.
 *
 * O link leva o token no FRAGMENTO (`#token=`), e não na query: o browser nunca envia o
 * fragmento ao servidor, por isso não fica nos logs do Caddy nem da API, nem no `Referer`.
 */
export function createPasswordReset(deps: {
  users: UserRepository;
  sessions: SessionRepository;
  resets: PasswordResetRepository;
  mailer: Mailer;
  bus: EventBus;
  /** `PUBLIC_URL` da configuração, nunca o `Host` do pedido. */
  publicUrl: string;
  log: (message: string, data: object) => void;
  now?: () => Date;
}) {
  const { users, sessions, resets, mailer, bus, publicUrl, log } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    async request(email: string): Promise<void> {
      const user = await users.findByEmail(normalizeEmail(email));
      if (!user) return; // nada a fazer, e o cliente nunca o sabe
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
      // O scrypt é lento de propósito: fora da transação, para ela durar pouco.
      const passwordHash = await hashPassword(password);
      const { userId, ended } = await inTransaction(async () => {
        const id = await resets.consume(hashToken(token), now());
        // Desconhecido, já usado ou fora do prazo: a mesma resposta (o link já não vale).
        if (!id) throw gone('Este link já não é válido. Peça um novo.');
        await users.setPasswordHash(id, passwordHash);
        return { userId: id, ended: await sessions.deleteAllForUser(id) };
      });

      // Depois do commit: fechar as ligações em tempo real dessas sessões, e avisar a pessoa
      // (se não foi ela, fica a saber, e pode recuperar a conta outra vez).
      for (const id of ended)
        await bus.publish(PRINCIPALS_CHANNEL, principalRevoked(sessionKey(id)));
      // A palavra-passe JÁ mudou: uma falha no aviso fica no log, e não vira um 500.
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
