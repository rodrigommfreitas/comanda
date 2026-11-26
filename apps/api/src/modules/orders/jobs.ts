import type { EventBus } from '../../platform/eventbus/index.ts';
import { createAnnouncer } from './events.ts';
import { toOrder, type OrderRepository } from './repository.ts';

/** Quantos pedidos expira, no máximo, numa passagem (a seguinte continua). */
const MAX_PER_RUN = 500;

/**
 * Tarefas do worker do módulo `orders`.
 *
 * Expirar não precisa de um lock: cada pedido passa de `awaiting_payment` a `expired`
 * com um `findOneAndUpdate` que tem o estado de origem no filtro. Se duas cópias do
 * worker correrem ao mesmo tempo, cada pedido é ganho por UMA delas, e só quem ganha
 * publica o aviso. Um lock só pouparia trabalho repetido; aqui não há trabalho repetido.
 */
/**
 * RGPD (plano, §10): os dados de um convidado (nome e email) só servem para o pedido e
 * para o chamar no balcão. Ao fim de 90 dias apagam-se; o pedido fica, para as contas.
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
    /** Expira os pedidos por pagar cujo prazo passou. Devolve quantos expirou. */
    async expireUnpaid(): Promise<number> {
      const at = now();
      let expired = 0;
      while (expired < MAX_PER_RUN) {
        const record = await deps.orders.expireOneDue(at);
        if (!record) break;
        expired += 1;
        // A caixa tira-o da fila; o cliente que o acompanha vê "expirado".
        await announce(toOrder(record));
      }
      return expired;
    },

    /**
     * Anonimiza os convidados com mais de 90 dias. Um só `updateMany`, idempotente: se
     * duas cópias do worker correrem ao mesmo tempo, a segunda já não encontra nada.
     */
    async anonymizeOldGuests(): Promise<number> {
      return deps.orders.anonymizeGuestsBefore(new Date(now().getTime() - GUEST_DATA_RETENTION_MS));
    },
  };
}

export type OrderJobs = ReturnType<typeof createOrderJobs>;
