'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Order } from '@comanda/contract';
import { api, ApiRequestError, errorMessage } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { showReadyNotification } from '@/lib/notifications';
import { ORDER_STATUS_LABEL } from '@/lib/order-status';
import { goToPayment } from '@/lib/payment-redirect';
import { useEventStream } from '@/lib/use-event-stream';
import { ReadyNotification } from './ready-notification';

/** The states in which asking for the "ready" notification still makes sense. */
const WAITING = new Set<Order['status']>(['awaiting_payment', 'paid', 'preparing']);

type State =
  | { kind: 'loading' }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; order: Order };

/**
 * Following the order. The browser sends the order access cookie on its own (httpOnly,
 * bound to /api/orders/<id>). The status arrives live over SSE (`order:<id>` channel).
 */
export function OrderTracking({ orderId }: { orderId: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    api.order(orderId).then(
      (order) => !cancelled && setState({ kind: 'ready', order }),
      (e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiRequestError && e.status === 404) setState({ kind: 'not-found' });
        else setState({ kind: 'error', message: errorMessage(e) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [orderId, version]);

  // The live status: each notice on the order channel rereads the order.
  useEventStream(
    state.kind === 'not-found' ? null : `/api/orders/${orderId}/stream`,
    refresh,
    refresh,
  );

  // The "ready" notification: only on the CHANGE to ready (opening an order that was already
  // ready does not notify), and only with the page hidden (when visible, the status already changes on screen).
  const status = state.kind === 'ready' ? state.order.status : null;
  const number = state.kind === 'ready' ? state.order.number : null;
  const previous = useRef<string | null>(null);
  useEffect(() => {
    if (!status) return;
    const before = previous.current;
    previous.current = status;
    if (before !== null && before !== 'ready' && status === 'ready' && number) {
      if (document.visibilityState === 'hidden') {
        void showReadyNotification(number, `/o/${orderId}`);
      }
    }
  }, [status, number, orderId]);

  if (state.kind === 'loading') return <p role="status">A carregar o pedido…</p>;
  if (state.kind === 'error') return <p role="alert">{state.message}</p>;
  if (state.kind === 'not-found') {
    return <p>Pedido não encontrado. Só o browser em que o pedido foi feito o pode acompanhar.</p>;
  }

  const { order } = state;
  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="number-label"
        className="flex flex-col items-center gap-2 rounded-xl border bg-card p-6"
      >
        <p id="number-label" className="text-sm text-muted-foreground">
          O seu número
        </p>
        <p className="text-6xl font-bold tracking-wider">{order.number}</p>
        <p role="status" className="text-lg font-medium">
          {ORDER_STATUS_LABEL[order.status]}
        </p>
        <p className="text-sm text-muted-foreground">Atualiza-se sozinho.</p>
        {order.status === 'awaiting_payment' && order.channel === 'online' && (
          <PayAgain orderId={order.id} />
        )}
        {WAITING.has(order.status) && <ReadyNotification />}
      </section>

      <section aria-labelledby="items-title" className="flex flex-col gap-2">
        <h2 id="items-title" className="text-xl font-semibold">
          Pedido
        </h2>
        <ul className="flex flex-col gap-2">
          {order.items.map((item) => (
            <li key={item.id} className="flex justify-between gap-4">
              <span>
                {item.quantity} × {item.name}
                {item.options.length > 0 && (
                  <span className="block text-sm text-muted-foreground">
                    {item.options.map((o) => o.name).join(', ')}
                  </span>
                )}
              </span>
              <span>{formatMoney(item.lineTotalCents, order.currency)}</span>
            </li>
          ))}
        </ul>
        <p className="flex justify-between border-t pt-2 font-semibold">
          <span>Total</span>
          <span>{formatMoney(order.totalCents, order.currency)}</span>
        </p>
        <p className="text-sm text-muted-foreground">
          Inclui IVA de {formatMoney(order.vatCents, order.currency)} ·{' '}
          {order.fulfillment === 'eat_in' ? 'Comer aqui' : 'Para levar'}
        </p>
      </section>
    </div>
  );
}

/**
 * The customer came back from the payment page without paying (cancelled, or closed the
 * tab): they can try again. If they just paid, the status changes on its own when the
 * provider confirmation (the webhook) arrives, and this button disappears.
 */
function PayAgain({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay() {
    setPending(true);
    setError(null);
    try {
      const payment = await api.startPayment(orderId);
      goToPayment(payment.redirectUrl, router.push);
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-2">
      <p className="text-center text-sm text-muted-foreground">
        Acabou de pagar? A confirmação chega em segundos. Se não pagou, pode tentar outra vez.
      </p>
      <button
        type="button"
        onClick={() => void pay()}
        disabled={pending}
        className="min-h-11 rounded-md bg-primary px-4 font-medium text-primary-foreground disabled:opacity-60"
      >
        {pending ? 'A abrir o pagamento…' : 'Pagar agora'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
