'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Order, OrderStatus } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';
import { formatMoney } from '@/lib/format';

/** Os estados, com nomes curtos para a lista do gerente. */
const STATUS_LABEL: Record<OrderStatus, string> = {
  awaiting_payment: 'Por pagar',
  paid: 'Pago',
  preparing: 'Em preparação',
  ready: 'Pronto',
  collected: 'Entregue',
  expired: 'Expirado',
  cancelled: 'Anulado',
};
const STATUSES = Object.keys(STATUS_LABEL).filter((s): s is OrderStatus => s in STATUS_LABEL);
const CHANNEL_LABEL = { online: 'Online', kiosk: 'Quiosque', pos: 'Caixa' } as const;
// O servidor decide (409/422); aqui só se escondem as ações que não fazem sentido.
const CANCELLABLE: OrderStatus[] = ['awaiting_payment', 'paid', 'preparing', 'ready'];
const REFUNDABLE: OrderStatus[] = ['paid', 'preparing', 'ready', 'collected'];

const time = (iso: string) =>
  new Intl.DateTimeFormat('pt-PT', { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(iso),
  );

/** "2,5" ou "2.50" → 250 cêntimos; null se não for um valor. */
function parseEuros(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}

/**
 * Os pedidos da loja, para o gerente: do mais recente para o mais antigo, paginados por
 * cursor ("Mostrar mais"). É aqui que se resolve um pedido esquecido de outro dia, que já
 * não aparece nas filas da cozinha.
 */
export function StoreOrders({ storeId }: { storeId: string }) {
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Order | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.storeOrders(storeId, status ? { status } : {}).then(
      (page) => {
        if (cancelled) return;
        setOrders(page.items);
        setNextCursor(page.nextCursor);
        setError(null);
      },
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [storeId, status, version]);

  async function more() {
    if (!nextCursor) return;
    try {
      const page = await api.storeOrders(storeId, {
        ...(status ? { status } : {}),
        cursor: nextCursor,
      });
      setOrders((current) => [...current, ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const onChanged = useCallback((order: Order) => {
    setSelected(order);
    setVersion((v) => v + 1);
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <label htmlFor="status-filter" className="text-sm font-medium">
          Estado
        </label>
        <select
          id="status-filter"
          value={status}
          onChange={(e) => {
            const value = e.target.value;
            setStatus(STATUSES.find((s) => s === value) ?? '');
          }}
          className="w-60 rounded-md border border-input bg-background px-3 py-2"
        >
          <option value="">Todos</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}

      <table className="w-full border-collapse text-left">
        <caption className="sr-only">Pedidos da loja</caption>
        <thead>
          <tr className="border-b text-sm text-muted-foreground">
            <th scope="col" className="py-2">
              Número
            </th>
            <th scope="col">Criado</th>
            <th scope="col">Canal</th>
            <th scope="col">Estado</th>
            <th scope="col" className="text-right">
              Total
            </th>
            <th scope="col">
              <span className="sr-only">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id} className="border-b">
              <th scope="row" className="py-2 font-semibold">
                {order.number}
              </th>
              <td>{time(order.createdAt)}</td>
              <td>{CHANNEL_LABEL[order.channel]}</td>
              <td>{STATUS_LABEL[order.status]}</td>
              <td className="text-right">
                {formatMoney(order.totalCents, order.currency)}
                {order.refundedCents > 0 && (
                  <span className="block text-sm text-muted-foreground">
                    devolvido {formatMoney(order.refundedCents, order.currency)}
                  </span>
                )}
              </td>
              <td className="text-right">
                <button
                  type="button"
                  onClick={() => setSelected(order)}
                  className="rounded-md border px-3 py-1 hover:bg-accent"
                >
                  Ver {order.number}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {orders.length === 0 && !error && <p className="text-muted-foreground">Sem pedidos.</p>}
      {nextCursor && (
        <button
          type="button"
          onClick={() => void more()}
          className="self-start rounded-md border px-4 py-2 hover:bg-accent"
        >
          Mostrar mais
        </button>
      )}

      <OrderDialog order={selected} onClose={() => setSelected(null)} onChanged={onChanged} />
    </div>
  );
}

/**
 * O detalhe de um pedido, num <dialog> nativo, com as ações do gerente. Cada ação é um
 * <form> com o motivo obrigatório (o servidor volta a exigi-lo: 400).
 */
function OrderDialog({
  order,
  onClose,
  onChanged,
}: {
  order: Order | null;
  onClose: () => void;
  onChanged: (order: Order) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (order && dialog && !dialog.open) dialog.showModal();
  }, [order]);

  async function run(action: () => Promise<Order>, form: HTMLFormElement) {
    setPending(true);
    setError(null);
    try {
      onChanged(await action());
      form.reset();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  function onCancel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!order) return;
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '');
    void run(
      () => api.orderTransition(order.id, { action: 'cancel', reason }),
      event.currentTarget,
    );
  }

  function onRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!order) return;
    const data = new FormData(event.currentTarget);
    const amountCents = parseEuros(String(data.get('amount') ?? ''));
    if (amountCents === null || amountCents < 1) {
      setError('Indique um valor a devolver (ex.: 2,50).');
      return;
    }
    const reason = String(data.get('reason') ?? '');
    void run(() => api.refundOrder(order.id, { amountCents, reason }), event.currentTarget);
  }

  const remaining = order ? order.totalCents - order.refundedCents : 0;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="order-dialog-title"
      onClose={() => {
        setError(null);
        onClose();
      }}
      className="m-auto w-full max-w-xl rounded-xl border bg-background p-0 text-foreground backdrop:bg-black/50"
    >
      {order && (
        <div className="flex flex-col gap-4 p-6">
          <h2 id="order-dialog-title" className="text-2xl font-semibold">
            Pedido {order.number}
          </h2>
          <p>
            {STATUS_LABEL[order.status]} · {CHANNEL_LABEL[order.channel]} ·{' '}
            {formatMoney(order.totalCents, order.currency)}
            {order.refundedCents > 0 &&
              ` (devolvido ${formatMoney(order.refundedCents, order.currency)})`}
          </p>
          {order.cancelReason && <p>Motivo da anulação: {order.cancelReason}</p>}
          <ul className="flex flex-col gap-1 text-sm">
            {order.items.map((item) => (
              <li key={item.id}>
                {item.quantity} × {item.name} · {formatMoney(item.lineTotalCents, order.currency)}
              </li>
            ))}
          </ul>
          <details>
            <summary className="cursor-pointer text-sm font-medium">Cronologia</summary>
            <ol className="mt-2 flex flex-col gap-1 text-sm">
              {order.timeline.map((step) => (
                <li key={`${step.status}-${step.at}`}>
                  {time(step.at)} · {STATUS_LABEL[step.status]}
                </li>
              ))}
            </ol>
          </details>

          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}

          {CANCELLABLE.includes(order.status) && (
            <form onSubmit={onCancel} className="flex flex-col gap-2 rounded-lg border p-3">
              <h3 className="font-medium">Anular o pedido</h3>
              <p id="cancel-hint" className="text-sm text-muted-foreground">
                {order.paidAt
                  ? `Devolve ${formatMoney(remaining, order.currency)} ao cliente.`
                  : 'Ainda não foi pago: não há nada a devolver.'}
              </p>
              <label htmlFor="cancel-reason" className="text-sm font-medium">
                Motivo da anulação
              </label>
              <input
                id="cancel-reason"
                name="reason"
                required
                minLength={3}
                maxLength={200}
                aria-describedby="cancel-hint"
                className="rounded-md border border-input bg-background px-3 py-2"
              />
              <button
                type="submit"
                disabled={pending}
                className="self-start rounded-md bg-danger px-4 py-2 font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                Anular {order.number}
              </button>
            </form>
          )}

          {REFUNDABLE.includes(order.status) && remaining > 0 && (
            <form onSubmit={onRefund} className="flex flex-col gap-2 rounded-lg border p-3">
              <h3 className="font-medium">Reembolso parcial</h3>
              <p id="refund-hint" className="text-sm text-muted-foreground">
                Pode devolver até {formatMoney(remaining, order.currency)}.
              </p>
              <label htmlFor="refund-amount" className="text-sm font-medium">
                Valor a devolver (€)
              </label>
              <input
                id="refund-amount"
                name="amount"
                inputMode="decimal"
                required
                autoComplete="off"
                aria-describedby="refund-hint"
                className="w-40 rounded-md border border-input bg-background px-3 py-2"
              />
              <label htmlFor="refund-reason" className="text-sm font-medium">
                Motivo do reembolso
              </label>
              <input
                id="refund-reason"
                name="reason"
                required
                minLength={3}
                maxLength={200}
                className="rounded-md border border-input bg-background px-3 py-2"
              />
              <button
                type="submit"
                disabled={pending}
                className="self-start rounded-md border px-4 py-2 font-medium hover:bg-accent disabled:opacity-50"
              >
                Reembolsar
              </button>
            </form>
          )}

          <form method="dialog" className="flex justify-end">
            <button type="submit" className="rounded-md border px-4 py-2 hover:bg-accent">
              Fechar
            </button>
          </form>
        </div>
      )}
    </dialog>
  );
}
