'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { CreateOrder, Fulfillment, Order, PosView, StoreMenu } from '@comanda/contract';
import { ProductCard } from '@/components/menu/product-card';
import { ChargeDialog } from '@/components/pos/charge-dialog';
import { SoldOutPanel } from '@/components/kitchen/sold-out-panel';
import { ScreenStatus } from '@/components/screens/screen-status';
import { api, changedTotal, errorMessage } from '@/lib/api';
import { useCart } from '@/lib/cart';
import { formatMoney } from '@/lib/format';
import { beep } from '@/lib/sound';
import { useEventStream } from '@/lib/use-event-stream';

const CHANNEL_LABEL = { online: 'Online', kiosk: 'Quiosque', pos: 'Caixa' } as const;

/**
 * The counter (POS): records counter orders, charges those awaiting payment (its own and
 * the kiosk "pay at the counter" ones) and hands over the ready ones.
 *
 * Everything in native elements: the search "shortcut" is a <form role="search"> (Enter with
 * a single result opens that product), and charging is a <dialog>. No hand-made key
 * handling (rule 13).
 */
export function PosScreen({ storeId }: { storeId: string }) {
  const [menu, setMenu] = useState<StoreMenu | null>(null);
  const [queues, setQueues] = useState<PosView>({ awaitingPayment: [], ready: [] });
  const [menuVersion, setMenuVersion] = useState(0);
  const [query, setQuery] = useState('');
  const [charging, setCharging] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newTotal, setNewTotal] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const cart = useCart(`pos:${storeId}`);
  const productList = useRef<HTMLUListElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const attempt = useRef<{ body: string; key: string } | null>(null);

  const loadQueues = useCallback(() => {
    api.posQueues(storeId).then(
      (view) => {
        // A new order awaiting payment (e.g. from the kiosk) plays a sound.
        const ids = new Set(view.awaitingPayment.map((o) => o.id));
        if (seen.current && [...ids].some((id) => !seen.current?.has(id))) beep(880);
        seen.current = ids;
        setQueues(view);
      },
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [storeId]);

  const loadMenu = useCallback(() => {
    api.storeMenu(storeId).then(setMenu, (e: unknown) => setError(errorMessage(e)));
  }, [storeId]);

  useEffect(loadMenu, [loadMenu, menuVersion]);

  const state = useEventStream(
    `/api/stores/${storeId}/stream?channels=pos,menu`,
    (event) => {
      if (event.type === 'product.availability' || event.type === 'menu.published') {
        setMenuVersion((v) => v + 1);
      } else {
        loadQueues();
      }
    },
    loadQueues,
  );

  const currency = menu?.currency ?? 'EUR';
  const needle = query.trim().toLocaleLowerCase('pt');
  const categories = (menu?.categories ?? [])
    .map((c) => ({
      ...c,
      products: c.products.filter((p) => p.name.toLocaleLowerCase('pt').includes(needle)),
    }))
    .filter((c) => c.products.length > 0);

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Enter opens the product if it is the only result, or if the name is exactly the one
    // searched for ("Clássico" next to "Menu Clássico").
    const matches = categories.flatMap((c) => c.products).filter((p) => !p.soldOut);
    const target =
      matches.length === 1
        ? matches[0]
        : matches.find((p) => p.name.toLocaleLowerCase('pt') === needle);
    if (!target) return;
    productList.current
      ?.querySelector<HTMLButtonElement>(`button[data-product-card="${target.id}"]`)
      ?.click();
  }

  async function register(form: HTMLFormElement, expectedTotalCents: number) {
    const data = new FormData(form);
    const fulfillment: Fulfillment = data.get('fulfillment') === 'eat_in' ? 'eat_in' : 'take_away';
    const name = String(data.get('name') ?? '').trim();
    const body: CreateOrder = {
      items: cart.lines.map((l) => ({
        productId: l.productId,
        optionIds: l.optionIds,
        quantity: l.quantity,
        ...(l.notes ? { notes: l.notes } : {}),
      })),
      fulfillment,
      ...(name ? { customer: { name } } : {}),
      expectedTotalCents,
    };
    // The same attempt reuses the key: a double click does not create two orders.
    const json = JSON.stringify(body);
    if (attempt.current?.body !== json) attempt.current = { body: json, key: crypto.randomUUID() };

    setPending(true);
    setError(null);
    try {
      const order = await api.createPosOrder(storeId, body, attempt.current.key);
      cart.clear();
      form.reset();
      attempt.current = null;
      loadQueues();
      setCharging(order);
    } catch (e) {
      const total = changedTotal(e);
      if (total !== undefined) setNewTotal(total);
      else setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  async function collect(order: Order) {
    setError(null);
    try {
      await api.orderTransition(order.id, { action: 'collect' });
    } catch (e) {
      setError(`${order.number}: ${errorMessage(e)}`);
    }
    loadQueues();
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <ScreenStatus state={state} title="Caixa" />
      <SoldOutPanel storeId={storeId} refreshKey={menuVersion} />
      <p role="alert" className="min-h-6 px-4 text-danger">
        {error}
      </p>

      <div className="grid flex-1 gap-4 p-4 lg:grid-cols-[3fr_2fr_2fr]">
        {/* ------------------------------------------------ products */}
        <section aria-labelledby="products-title" className="flex flex-col gap-3">
          <h2 id="products-title" className="text-lg font-semibold">
            Produtos
          </h2>
          <form role="search" onSubmit={onSearch}>
            <label htmlFor="pos-search" className="sr-only">
              Procurar produto
            </label>
            <input
              id="pos-search"
              type="search"
              placeholder="Procurar produto (Enter abre o produto)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2"
            />
          </form>
          {!menu && <p role="status">A carregar o menu…</p>}
          <ul ref={productList} className="flex flex-col gap-4">
            {categories.map((category) => (
              <li key={category.id}>
                <h3 className="mb-2 font-medium text-muted-foreground">{category.name}</h3>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {category.products.map((product) => (
                    <li key={product.id}>
                      <ProductCard
                        product={product}
                        currency={currency}
                        storeId={storeId}
                        cartKey={`pos:${storeId}`}
                        image="none"
                      />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>

        {/* ------------------------------------------------ order being recorded */}
        <section aria-labelledby="new-order-title" className="flex flex-col gap-3">
          <h2 id="new-order-title" className="text-lg font-semibold">
            Novo pedido
          </h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void register(e.currentTarget, cart.totalCents);
            }}
            className="flex flex-col gap-3 rounded-lg border p-3"
          >
            {cart.lines.length === 0 ? (
              <p className="text-muted-foreground">Escolha os produtos à esquerda.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {cart.lines.map((line) => (
                  <li key={line.key} className="flex flex-col gap-1 border-b pb-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium">{line.name}</span>
                      <span>{formatMoney(line.unitCents * line.quantity, currency)}</span>
                    </div>
                    {line.optionNames.length > 0 && (
                      <p className="text-sm text-muted-foreground">{line.optionNames.join(', ')}</p>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Menos um ${line.name}`}
                        disabled={line.quantity <= 1}
                        onClick={() => cart.setQuantity(line.key, line.quantity - 1)}
                        className="h-9 w-9 rounded-md border hover:bg-accent disabled:opacity-50"
                      >
                        −
                      </button>
                      <span aria-label={`Quantidade de ${line.name}`}>{line.quantity}</span>
                      <button
                        type="button"
                        aria-label={`Mais um ${line.name}`}
                        disabled={line.quantity >= 20}
                        onClick={() => cart.setQuantity(line.key, line.quantity + 1)}
                        className="h-9 w-9 rounded-md border hover:bg-accent disabled:opacity-50"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => cart.remove(line.key)}
                        className="ml-auto text-sm text-danger underline"
                      >
                        Remover {line.name}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <fieldset className="flex gap-4">
              <legend className="sr-only">Como quer o pedido?</legend>
              <label className="flex items-center gap-2">
                <input type="radio" name="fulfillment" value="take_away" defaultChecked /> Levar
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="fulfillment" value="eat_in" /> Comer aqui
              </label>
            </fieldset>
            <div className="flex flex-col gap-1">
              <label htmlFor="pos-name" className="text-sm font-medium">
                Nome do cliente (opcional)
              </label>
              <input
                id="pos-name"
                name="name"
                maxLength={60}
                autoComplete="off"
                className="rounded-md border border-input bg-background px-3 py-2"
              />
            </div>

            {newTotal !== null && (
              <div
                role="alert"
                className="flex flex-col gap-2 rounded-lg border border-warning p-3"
              >
                <p>
                  O menu mudou: o total é agora <strong>{formatMoney(newTotal, currency)}</strong>.
                </p>
                <button
                  type="button"
                  className="self-start rounded-md border px-3 py-1.5 hover:bg-accent"
                  onClick={(e) => {
                    const form = e.currentTarget.form;
                    setNewTotal(null);
                    if (form) void register(form, newTotal);
                  }}
                >
                  Confirmar o novo total
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={pending || cart.lines.length === 0}
              className="rounded-md bg-primary px-4 py-3 text-lg font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              Registar e cobrar {formatMoney(cart.totalCents, currency)}
            </button>
          </form>
        </section>

        {/* ------------------------------------------------ queues */}
        <div className="flex flex-col gap-6">
          <section aria-labelledby="awaiting-title" className="flex flex-col gap-2">
            <h2 id="awaiting-title" className="text-lg font-semibold">
              A aguardar pagamento ({queues.awaitingPayment.length})
            </h2>
            <ul className="flex flex-col gap-2">
              {queues.awaitingPayment.map((order) => (
                <li
                  key={order.id}
                  className="flex items-center justify-between gap-2 rounded-lg border bg-card p-3"
                >
                  <span className="flex flex-col">
                    <span className="text-2xl font-bold">{order.number}</span>
                    <span className="text-sm text-muted-foreground">
                      {CHANNEL_LABEL[order.channel]}
                      {order.customerName && ` · ${order.customerName}`} ·{' '}
                      {formatMoney(order.totalCents, order.currency)}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setCharging(order)}
                    className="rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    Cobrar {order.number}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="ready-title" className="flex flex-col gap-2">
            <h2 id="ready-title" className="text-lg font-semibold">
              Prontos para entregar ({queues.ready.length})
            </h2>
            <ul className="flex flex-col gap-2">
              {queues.ready.map((order) => (
                <li
                  key={order.id}
                  className="flex items-center justify-between gap-2 rounded-lg border bg-card p-3"
                >
                  <span className="text-2xl font-bold">{order.number}</span>
                  <button
                    type="button"
                    onClick={() => void collect(order)}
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

      <ChargeDialog order={charging} onClose={() => setCharging(null)} onPaid={loadQueues} />
    </div>
  );
}
