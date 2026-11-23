'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Order, OrderTransition, StationType } from '@comanda/contract';
import { ScreenStatus } from '@/components/screens/screen-status';
import { SoldOutPanel } from '@/components/kitchen/sold-out-panel';
import { api, errorMessage } from '@/lib/api';
import { beep } from '@/lib/sound';
import { useEventStream } from '@/lib/use-event-stream';
import { useWorkerClock } from '@/lib/use-worker-clock';
import { cn } from '@comanda/ui/lib/utils';

const TICKET_LABEL = { queued: 'na fila', in_progress: 'em preparação', done: 'feito' } as const;

/**
 * KDS em modo montagem: cada pedido completo, com o estado de cada posição. "Marcar
 * pronto" só fica ativo quando todas acabaram (e o servidor volta a verificar).
 */
export function AssemblyScreen({ storeId }: { storeId: string }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [stations, setStations] = useState<StationType[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [menuVersion, setMenuVersion] = useState(0);
  const now = useWorkerClock();
  const seen = useRef<Set<string> | null>(null);

  const load = useCallback(() => {
    api.assemblyQueue(storeId).then(
      (list) => {
        const ids = new Set(list.items.map((o) => o.id));
        if (seen.current && [...ids].some((id) => !seen.current?.has(id))) beep(660);
        seen.current = ids;
        setOrders(list.items);
      },
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [storeId]);

  useEffect(() => {
    api.stations(storeId).then(
      (list) => setStations(list.items),
      () => {},
    );
  }, [storeId]);

  const state = useEventStream(
    `/api/stores/${storeId}/stream?channels=assembly,menu`,
    (event) => {
      // Os avisos do menu (esgotar, nova versão) só refrescam o painel de esgotar.
      if (event.type === 'product.availability' || event.type === 'menu.published') {
        setMenuVersion((v) => v + 1);
      } else {
        load();
      }
    },
    load,
  );

  async function act(order: Order, action: OrderTransition['action']) {
    setError(null);
    try {
      await api.orderTransition(order.id, { action });
    } catch (e) {
      setError(`${order.number}: ${errorMessage(e)}`);
    }
    load();
  }

  const stationName = (id: string | undefined) =>
    stations.find((s) => s.id === id)?.name ?? 'Posição';
  const assembling = orders.filter((o) => o.status !== 'ready');
  const ready = orders.filter((o) => o.status === 'ready');

  return (
    <div className="flex min-h-dvh flex-col">
      <ScreenStatus state={state} title="Cozinha · Montagem" />
      <SoldOutPanel storeId={storeId} refreshKey={menuVersion} />
      <p role="alert" className="min-h-6 px-4 text-danger">
        {error}
      </p>
      <div className="grid flex-1 gap-4 p-4 lg:grid-cols-[2fr_1fr]">
        <section aria-labelledby="assembling-title" className="flex flex-col gap-3">
          <h2 id="assembling-title" className="text-lg font-semibold">
            A juntar ({assembling.length})
          </h2>
          <ul className="grid gap-3 md:grid-cols-2">
            {assembling.map((order) => {
              const allDone = order.tickets.every((t) => t.status === 'done');
              const waitedMin = Math.floor(
                (now - Date.parse(order.paidAt ?? order.createdAt)) / 60_000,
              );
              return (
                <li key={order.id}>
                  <article
                    aria-labelledby={`asm-${order.id}`}
                    className={cn(
                      'flex flex-col gap-2 rounded-lg border-2 bg-card p-3',
                      waitedMin >= 8 && 'border-danger',
                    )}
                  >
                    <header className="flex items-baseline justify-between">
                      <h3 id={`asm-${order.id}`} className="text-2xl font-bold">
                        {order.number}
                      </h3>
                      <span className="text-sm text-muted-foreground">
                        {order.fulfillment === 'eat_in' ? 'Comer aqui' : 'Levar'} · {waitedMin} min
                      </span>
                    </header>
                    <ul className="flex flex-col gap-1">
                      {order.items.map((item) => {
                        const ticket = order.tickets.find((t) => t.itemIds.includes(item.id));
                        return (
                          <li key={item.id} className="flex justify-between gap-2">
                            <span>
                              {item.quantity} × {item.name}
                              {item.options.length > 0 && (
                                <span className="block text-sm text-muted-foreground">
                                  {item.options.map((o) => o.name).join(', ')}
                                </span>
                              )}
                            </span>
                            <span
                              className={cn(
                                'whitespace-nowrap text-sm',
                                ticket?.status === 'done'
                                  ? 'text-success'
                                  : ticket
                                    ? 'text-warning'
                                    : 'text-muted-foreground',
                              )}
                            >
                              {ticket
                                ? `${stationName(ticket.stationTypeId)}: ${TICKET_LABEL[ticket.status]}`
                                : 'juntar aqui'}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                    <button
                      type="button"
                      disabled={!allDone}
                      onClick={() => void act(order, 'ready')}
                      className="rounded-md bg-primary px-4 py-3 text-lg font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                    >
                      Marcar pronto {order.number}
                    </button>
                  </article>
                </li>
              );
            })}
          </ul>
        </section>

        <section aria-labelledby="ready-title" className="flex flex-col gap-3">
          <h2 id="ready-title" className="text-lg font-semibold">
            Prontos para entregar ({ready.length})
          </h2>
          <ul className="flex flex-col gap-2">
            {ready.map((order) => (
              <li
                key={order.id}
                className="flex items-center justify-between gap-2 rounded-lg border bg-card p-3"
              >
                <span className="text-2xl font-bold">{order.number}</span>
                <button
                  type="button"
                  onClick={() => void act(order, 'collect')}
                  className="rounded-md border px-3 py-2 hover:bg-accent"
                >
                  Entregar {order.number}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
