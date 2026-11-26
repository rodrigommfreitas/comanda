import { inTransaction } from '../../platform/db/mongo.ts';
import { forbidden, unauthorized } from '../../platform/errors.ts';
import type { EventBus } from '../../platform/eventbus/index.ts';
import {
  principalRevoked,
  PRINCIPALS_CHANNEL,
  verifyPassword,
} from '../../platform/identity/index.ts';
import type { PasswordResetRepository, SessionRepository, UserRepository } from './repository.ts';

/**
 * O que OUTROS módulos guardam sobre a pessoa. O `identity` não os importa (fronteiras):
 * recebe estas funções em `createModules`, como o `orders` recebe o `cancel` do `payments`.
 */
export interface AccountData {
  /** `tenancy`: sai de todas as organizações e lojas (409 se for a única dona de uma). */
  leaveAll(userId: string): Promise<unknown>;
  /** `orders`: os pedidos ficam, sem a conta, o nome e o email. */
  forgetCustomer(userId: string): Promise<unknown>;
}

/**
 * Apagar a conta (RGPD, plano §10). Pede a palavra-passe outra vez: uma sessão roubada
 * (um computador deixado aberto) não chega para apagar a conta de alguém.
 *
 * Tudo numa transação, uma operação de cada vez (nunca `Promise.all` numa transação):
 * sair das equipas, anonimizar os pedidos, apagar as sessões e os pedidos de recuperação,
 * e por fim a pessoa. Se for a única dona de uma organização, o `tenancy` lança 409 e
 * nada muda. Depois do commit, fecham-se TODAS as ligações SSE da pessoa (`user:<id>`).
 */
export function createAccountDeletion(deps: {
  users: UserRepository;
  sessions: SessionRepository;
  resets: PasswordResetRepository;
  data: AccountData;
  bus: EventBus;
}) {
  const { users, sessions, resets, data, bus } = deps;

  return async function deleteAccount(userId: string, password: string): Promise<void> {
    const hash = await users.passwordHashOf(userId);
    if (!hash) throw unauthorized();
    // O scrypt é lento de propósito: corre FORA da transação, para ela durar pouco.
    const ok = await verifyPassword(password, hash);
    // 403 e não 401: quem pede está autenticado; só a confirmação falhou.
    if (!ok) throw forbidden('A palavra-passe não está certa');

    await inTransaction(async () => {
      await data.leaveAll(userId);
      await data.forgetCustomer(userId);
      await sessions.deleteAllForUser(userId);
      await resets.deleteForUser(userId);
      await users.delete(userId);
    });

    // A chave da PESSOA (e não de uma sessão): fecha as ligações de todos os aparelhos.
    await bus.publish(PRINCIPALS_CHANNEL, principalRevoked(`user:${userId}`));
  };
}
