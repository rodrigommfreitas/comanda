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
 * What OTHER modules keep about the person. `identity` does not import them (boundaries):
 * it receives these functions in `createModules`, as `orders` receives `cancel` from `payments`.
 */
export interface AccountData {
  /** `tenancy`: leaves every organization and store (409 if they are the only owner of one). */
  leaveAll(userId: string): Promise<unknown>;
  /** `orders`: the orders stay, without the account, the name and the email. */
  forgetCustomer(userId: string): Promise<unknown>;
}

/**
 * Deleting the account (GDPR, plan §10). It asks for the password again: a stolen session
 * (a computer left open) is not enough to delete someone's account.
 *
 * Everything in one transaction, one operation at a time (never `Promise.all` in a transaction):
 * leave the teams, anonymize the orders, delete the sessions and reset requests, and
 * finally the person. If they are the only owner of an organization, `tenancy` throws 409 and
 * nothing changes. After the commit, ALL of the person's SSE connections close (`user:<id>`).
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
    // scrypt is slow on purpose: it runs OUTSIDE the transaction, to keep it short.
    const ok = await verifyPassword(password, hash);
    // 403 rather than 401: the requester is authenticated; only the confirmation failed.
    if (!ok) throw forbidden('A palavra-passe não está certa');

    await inTransaction(async () => {
      await data.leaveAll(userId);
      await data.forgetCustomer(userId);
      await sessions.deleteAllForUser(userId);
      await resets.deleteForUser(userId);
      await users.delete(userId);
    });

    // The PERSON's key (not a session's): closes the connections on every device.
    await bus.publish(PRINCIPALS_CHANNEL, principalRevoked(`user:${userId}`));
  };
}
