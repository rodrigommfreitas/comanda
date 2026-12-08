'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import type { CreateOrder, Fulfillment } from '@comanda/contract';
import { Field, FormError, SubmitButton } from '@/components/form';
import { api, changedTotal, errorMessage } from '@/lib/api';
import { goToPayment } from '@/lib/payment-redirect';
import { useCart } from '@/lib/cart';
import { formatMoney } from '@/lib/format';
import { useMe } from '@/lib/use-me';
import { useOnline } from '@/lib/use-online';

/**
 * Online order checkout (guest). The browser sends only ids, options and quantities;
 * `expectedTotalCents` is the total the customer saw, so the server detects a menu that
 * changed meanwhile (409 with the new total).
 */
export function CheckoutForm({
  storeId,
  currency,
  menuHref,
}: {
  storeId: string;
  currency: string;
  menuHref: string;
}) {
  const router = useRouter();
  const cart = useCart(storeId);
  const [error, setError] = useState<string | null>(null);
  const [newTotal, setNewTotal] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const online = useOnline();
  const me = useMe();
  // The same attempt (the same body) reuses the key: retrying after a network failure
  // returns the same order instead of creating two.
  const attempt = useRef<{ body: string; key: string } | null>(null);

  if (cart.lines.length === 0) {
    return (
      <p>
        O carrinho está vazio.{' '}
        <Link href={menuHref} className="text-primary underline">
          Voltar ao menu
        </Link>
      </p>
    );
  }

  async function place(form: HTMLFormElement, expectedTotalCents: number) {
    const data = new FormData(form);
    const fulfillment: Fulfillment = data.get('fulfillment') === 'eat_in' ? 'eat_in' : 'take_away';
    const body: CreateOrder = {
      items: cart.lines.map((l) => ({
        productId: l.productId,
        optionIds: l.optionIds,
        quantity: l.quantity,
        ...(l.notes ? { notes: l.notes } : {}),
      })),
      fulfillment,
      customer: { name: String(data.get('name')), email: String(data.get('email')) },
      expectedTotalCents,
    };
    const json = JSON.stringify(body);
    if (attempt.current?.body !== json) attempt.current = { body: json, key: crypto.randomUUID() };

    setPending(true);
    setError(null);
    try {
      const order = await api.createOrder(storeId, body, attempt.current.key);
      cart.clear();
      const payment = await api.startPayment(order.id);
      goToPayment(payment.redirectUrl, router.push);
    } catch (e) {
      const total = changedTotal(e);
      if (total !== undefined) setNewTotal(total);
      else setError(errorMessage(e));
      setPending(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void place(event.currentTarget, cart.totalCents);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      <section aria-labelledby="cart-title" className="flex flex-col gap-3">
        <h2 id="cart-title" className="text-xl font-semibold">
          O seu pedido
        </h2>
        <ul className="flex flex-col gap-3">
          {cart.lines.map((line) => (
            <li key={line.key} className="flex flex-col gap-2 rounded-lg border p-3">
              <div className="flex items-baseline justify-between gap-4">
                <span className="font-medium">{line.name}</span>
                <span>{formatMoney(line.unitCents * line.quantity, currency)}</span>
              </div>
              {line.optionNames.length > 0 && (
                <p className="text-sm text-muted-foreground">{line.optionNames.join(', ')}</p>
              )}
              {line.notes && <p className="text-sm italic">“{line.notes}”</p>}
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                  Quantidade
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={line.quantity}
                    onChange={(e) =>
                      cart.setQuantity(
                        line.key,
                        Math.min(20, Math.max(1, Number(e.target.value) || 1)),
                      )
                    }
                    className="w-16 rounded-md border border-input bg-background px-2 py-1"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => cart.remove(line.key)}
                  className="text-sm text-danger underline"
                >
                  Remover {line.name}
                </button>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-lg">
          Total: <strong>{formatMoney(cart.totalCents, currency)}</strong>{' '}
          <span className="text-sm text-muted-foreground">(IVA incluído)</span>
        </p>
      </section>

      <section aria-labelledby="details-title" className="flex flex-col gap-3">
        <h2 id="details-title" className="text-xl font-semibold">
          Os seus dados
        </h2>
        {/* With a session, the order goes on the account (the server knows it from the session, never from
            this form) and the fields come pre-filled; the `key` rebuilds them when `me`
            arrives, because `defaultValue` only counts on the first paint. */}
        {me ? (
          <p role="status" className="text-sm text-muted-foreground">
            Este pedido fica no histórico da sua conta.
          </p>
        ) : me === null ? (
          <p className="text-sm text-muted-foreground">
            Tem conta?{' '}
            <Link
              href={`/login?next=${encodeURIComponent(`${menuHref}/checkout`)}`}
              className="text-primary underline"
            >
              Entrar para guardar o pedido no histórico
            </Link>
          </p>
        ) : null}
        <Field
          key={`name-${me?.user.id ?? ''}`}
          label="Nome"
          name="name"
          autoComplete="given-name"
          required
          maxLength={60}
          defaultValue={me?.user.name}
        />
        <Field
          key={`email-${me?.user.id ?? ''}`}
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={me?.user.email}
          hint="Só para o recibo. O pedido é chamado pelo número."
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">Como quer o pedido?</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="fulfillment" value="take_away" defaultChecked /> Para levar
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="fulfillment" value="eat_in" /> Comer aqui
          </label>
        </fieldset>
      </section>

      {newTotal !== null && (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border border-warning p-3">
          <p>
            O menu mudou entretanto: o total é agora{' '}
            <strong>{formatMoney(newTotal, currency)}</strong>.
          </p>
          <button
            type="button"
            className="self-start rounded-md border px-3 py-1.5 hover:bg-accent"
            onClick={(e) => {
              const form = e.currentTarget.form;
              setNewTotal(null);
              if (form) void place(form, newTotal);
            }}
          >
            Confirmar e continuar
          </button>
        </div>
      )}
      <FormError message={error} />
      {!online && (
        <p role="status" className="rounded-lg border-2 border-warning px-4 py-3 font-medium">
          Sem ligação: só pode pagar quando a rede voltar.
        </p>
      )}
      <SubmitButton disabled={pending || !online}>
        {pending ? 'A preparar o pagamento…' : `Pagar ${formatMoney(cart.totalCents, currency)}`}
      </SubmitButton>
    </form>
  );
}
