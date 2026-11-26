'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { MyOrder } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';
import { addToCart } from '@/lib/cart';
import { formatMoney } from '@/lib/format';
import { ORDER_STATUS_LABEL } from '@/lib/order-status';
import { reorderLines } from '@/lib/reorder';

const when = (iso: string) =>
  new Intl.DateTimeFormat('pt-PT', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

type Repeat = { added: number; skipped: string[]; menuHref: string } | { error: string };

/**
 * "Os meus pedidos": os feitos com esta conta, em todas as cadeias, por cursor
 * ("Carregar mais", sem números de página). "Repetir" mete os mesmos itens no carrinho
 * DESSA loja, contra o menu de hoje, e diz o que ficou de fora; o cliente revê e paga.
 */
export function MyOrders() {
  const [items, setItems] = useState<MyOrder[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [repeats, setRepeats] = useState<Record<string, Repeat>>({});

  useEffect(() => {
    let cancelled = false;
    api.myOrders().then(
      (page) => {
        if (cancelled) return;
        setItems(page.items);
        setNextCursor(page.nextCursor);
      },
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await api.myOrders(nextCursor);
      setItems((current) => [...(current ?? []), ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }

  async function repeat({ order, organization, store }: MyOrder) {
    let result: Repeat;
    try {
      const menu = await api.storeMenu(order.storeId);
      const { lines, skipped } = reorderLines(order, menu);
      if (lines.length > 0) addToCart(order.storeId, lines);
      result = {
        added: lines.reduce((n, l) => n + l.quantity, 0),
        skipped,
        menuHref: `/${organization.slug}/${store.slug}`,
      };
    } catch (e) {
      result = { error: errorMessage(e) };
    }
    setRepeats((current) => ({ ...current, [order.id]: result }));
  }

  if (error) return <p role="alert">{error}</p>;
  if (!items) return <p role="status">A carregar os pedidos…</p>;
  if (items.length === 0) {
    return (
      <p className="text-muted-foreground">
        Ainda não tem pedidos feitos com esta conta. Os pedidos feitos sem entrar (como convidado)
        não aparecem aqui.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ul aria-label="Os meus pedidos" className="flex flex-col gap-3">
        {items.map((entry) => {
          const { order, store, organization } = entry;
          const done = repeats[order.id];
          const titleId = `order-${order.id}`;
          return (
            <li key={order.id}>
              <article
                aria-labelledby={titleId}
                className="flex flex-col gap-2 rounded-xl border bg-card p-4"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 id={titleId} className="text-lg font-semibold">
                    {order.number} · {store.name}
                  </h3>
                  <span className="font-medium">
                    {formatMoney(order.totalCents, order.currency)}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">
                  {organization.name} · {when(order.createdAt)} · {ORDER_STATUS_LABEL[order.status]}
                </p>
                <p className="text-sm">
                  {order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/o/${order.id}`}
                    className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-accent"
                  >
                    Ver<span className="sr-only"> o pedido {order.number}</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => void repeat(entry)}
                    className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    Repetir<span className="sr-only"> o pedido {order.number}</span>
                  </button>
                </div>
                <div role="status" className="text-sm">
                  {done && 'error' in done && <p className="text-danger">{done.error}</p>}
                  {done && 'added' in done && (
                    <>
                      <p>
                        {done.added > 0
                          ? `Juntámos ${done.added} ${done.added === 1 ? 'item' : 'itens'} ao carrinho, com os preços de hoje.`
                          : 'Nada deste pedido se pode repetir hoje.'}
                      </p>
                      {done.skipped.length > 0 && (
                        <ul className="list-disc pl-5 text-muted-foreground">
                          {done.skipped.map((s) => (
                            <li key={s}>{s}</li>
                          ))}
                        </ul>
                      )}
                      {done.added > 0 && (
                        <Link href={done.menuHref} className="text-primary underline">
                          Ir para o menu de {store.name} e pagar
                        </Link>
                      )}
                    </>
                  )}
                </div>
              </article>
            </li>
          );
        })}
      </ul>
      {nextCursor && (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={loadingMore}
          className="self-start rounded-md border px-4 py-2 font-medium hover:bg-accent disabled:opacity-50"
        >
          {loadingMore ? 'A carregar…' : 'Carregar mais'}
        </button>
      )}
    </div>
  );
}
