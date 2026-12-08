'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CounterPayment, Order } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';
import { formatMoney } from '@/lib/format';

type Method = CounterPayment['method'];

const METHOD_LABEL: Record<Method, string> = {
  cash: 'Dinheiro',
  card: 'Multibanco',
  mbway: 'MB Way',
};

const METHODS: readonly Method[] = ['cash', 'card', 'mbway'];

/** "12,5" or "12.50" → 1250 cents; null if it is not an amount. */
function parseEuros(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}

/**
 * Charging an order at the counter. A NATIVE <dialog> (`showModal()` traps focus, Esc
 * closes it and focus returns to the button that opened it). The change shown is only a
 * help: the server calculates it again and refuses (422) an amount below the total.
 */
export function ChargeDialog({
  order,
  onClose,
  onPaid,
}: {
  order: Order | null;
  onClose: () => void;
  onPaid: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [method, setMethod] = useState<Method>('cash');
  const [tendered, setTendered] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ number: string; changeCents: number } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (order && dialog && !dialog.open) dialog.showModal();
  }, [order]);

  function reset() {
    setMethod('cash');
    setTendered('');
    setError(null);
    setPending(false);
    setResult(null);
  }

  const tenderedCents = parseEuros(tendered);
  const changeCents = order && tenderedCents !== null ? tenderedCents - order.totalCents : null;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!order) return;
    let body: CounterPayment;
    if (method === 'cash') {
      if (tenderedCents === null) {
        setError('Indique o valor entregue pelo cliente.');
        return;
      }
      body = { method: 'cash', amountTenderedCents: tenderedCents };
    } else {
      body = { method };
    }
    setPending(true);
    setError(null);
    try {
      const paid = await api.counterPayment(order.id, body);
      setResult({ number: paid.order.number, changeCents: paid.changeCents });
      onPaid();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="charge-title"
      onClose={() => {
        reset();
        onClose();
      }}
      className="m-auto w-full max-w-md rounded-xl border bg-background p-0 text-foreground backdrop:bg-black/50"
    >
      {order && (
        <div className="flex flex-col gap-4 p-6">
          <h2 id="charge-title" className="text-2xl font-semibold">
            Cobrar {order.number}
          </h2>
          <p className="text-4xl font-bold">{formatMoney(order.totalCents, order.currency)}</p>

          {result ? (
            <>
              <p role="status" className="text-lg">
                {result.number} pago.
                {result.changeCents > 0 && (
                  <>
                    {' '}
                    Troco: <strong>{formatMoney(result.changeCents, order.currency)}</strong>
                  </>
                )}
              </p>
              <form method="dialog">
                <button
                  type="submit"
                  className="w-full rounded-md bg-primary px-4 py-3 font-medium text-primary-foreground hover:bg-primary/90"
                >
                  Fechar
                </button>
              </form>
            </>
          ) : (
            <form onSubmit={onSubmit} className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 font-medium">Método</legend>
                {METHODS.map((m) => (
                  <label key={m} className="flex items-center gap-2 rounded-md border p-3">
                    <input
                      type="radio"
                      name="method"
                      value={m}
                      checked={method === m}
                      onChange={() => setMethod(m)}
                    />
                    {METHOD_LABEL[m]}
                  </label>
                ))}
              </fieldset>

              {method === 'cash' && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="tendered" className="font-medium">
                    Valor entregue (€)
                  </label>
                  <input
                    id="tendered"
                    name="tendered"
                    inputMode="decimal"
                    autoComplete="off"
                    value={tendered}
                    onChange={(e) => setTendered(e.target.value)}
                    aria-describedby="change-hint"
                    className="rounded-md border border-input bg-background px-3 py-2 text-lg"
                  />
                  <p id="change-hint" aria-live="polite" className="text-sm">
                    {changeCents === null
                      ? 'Ex.: 20 ou 12,50'
                      : changeCents < 0
                        ? `Faltam ${formatMoney(-changeCents, order.currency)}`
                        : `Troco: ${formatMoney(changeCents, order.currency)}`}
                  </p>
                </div>
              )}

              {error && (
                <p role="alert" className="text-danger">
                  {error}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => dialogRef.current?.close()}
                  className="flex-1 rounded-md border px-4 py-3 hover:bg-accent"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={pending}
                  className="flex-1 rounded-md bg-primary px-4 py-3 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                >
                  Confirmar pagamento
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </dialog>
  );
}
