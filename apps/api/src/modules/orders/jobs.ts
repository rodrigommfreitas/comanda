import type { EventBus } from '../../platform/eventbus/index.ts';
import { createAnnouncer } from './events.ts';
import { toOrder, type OrderRepository } from './repository.ts';

/** The maximum number of orders expired in one pass (the next pass continues). */
const MAX_PER_RUN = 500;

/**
 * Worker jobs of the `orders` module.
 *
 * Expiring needs no lock: each order goes from `awaiting_payment` to `expired` with a
 * `findOneAndUpdate` that has the source state in the filter. If two worker copies run
 * at the same time, each order is won by ONE of them, and only the winner publishes the
 * notice. A lock would only save repeated work; here there is no repeated work.
 */
/**
 * GDPR (plan, §10): a guest's data (name and email) only serves the order and calling
 * them at the counter. After 90 days it is deleted; the order stays, for the accounts.
 */
export const GUEST_DATA_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export function createOrderJobs(deps: {
  orders: OrderRepository;
  bus: EventBus;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());
  const announce = createAnnouncer(deps.bus);

  return {
    /** Expires the unpaid orders whose deadline has passed. Returns how many it expired. */
    async expireUnpaid(): Promise<number> {
      const at = now();
      let expired = 0;
      while (expired < MAX_PER_RUN) {
        const record = await deps.orders.expireOneDue(at);
        if (!record) break;
        expired += 1;
        // The counter removes it from the queue; the customer following it sees "expired".
        await announce(toOrder(record));
      }
      return expired;
    },

    /**
     * Anonymizes guests older than 90 days. A single idempotent `updateMany`: if two
     * worker copies run at the same time, the second one finds nothing left.
     */
    async anonymizeOldGuests(): Promise<number> {
      return deps.orders.anonymizeGuestsBefore(new Date(now().getTime() - GUEST_DATA_RETENTION_MS));
    },
  };
}

export type OrderJobs = ReturnType<typeof createOrderJobs>;
