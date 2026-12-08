'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CreateOrder, Fulfillment, Order, StoreMenu } from '@comanda/contract';
import { ProductCard } from '@/components/menu/product-card';
import { api, ApiRequestError, changedTotal, errorMessage } from '@/lib/api';
import { useCart } from '@/lib/cart';
import { formatMoney } from '@/lib/format';
import { DICTIONARIES, type Lang } from '@/lib/i18n';
import { useEventStream } from '@/lib/use-event-stream';
import { useInactivity } from '@/lib/use-inactivity';
import { useOnline } from '@/lib/use-online';
import { enterFullscreen, useWakeLock } from '@/lib/use-wake-lock';

/** After showing the number, the kiosk goes back to the start on its own. */
const DONE_RESET_MS = 20_000;

type Phase =
  | { kind: 'welcome' }
  | { kind: 'fulfillment' }
  | { kind: 'ordering' }
  | { kind: 'paying'; order: Order; intentId: string; declined: boolean }
  | { kind: 'done'; order: Order; paid: boolean };

type Device =
  | { kind: 'loading' }
  | { kind: 'not-paired' }
  | { kind: 'offline' }
  | { kind: 'ready'; storeId: string; name: string };

/** A touch button: at least 64 px tall (plan, §4.2). */
const big =
  'min-h-16 rounded-xl px-6 text-xl font-semibold disabled:opacity-50 focus-visible:outline-4';
const primary = `${big} bg-primary text-primary-foreground hover:bg-primary/90`;
const secondary = `${big} border-2 bg-card hover:bg-accent`;

/**
 * The kiosk: a paired screen (`kiosk` device) that knows its store. The server gives the
 * order the `kiosk` channel because of this principal, not because the body says so.
 */
export function KioskScreen() {
  const [device, setDevice] = useState<Device>({ kind: 'loading' });
  const online = useOnline();

  // Who is this screen? Asked only while unknown: a kiosk already running does NOT ask
  // again when the network blinks (a failure there swapped the whole kiosk for the
  // "unavailable" screen and lost the cart; with the network down the banner and the
  // disabled buttons are enough). Offline at startup (the page reopened from the Service Worker copy)
  // it shows "unavailable", and tries again when the network returns. Only a server
  // response (401) means "not paired".
  const known = device.kind === 'ready' || device.kind === 'not-paired';
  useEffect(() => {
    if (!online || known) return;
    api.deviceMe().then(
      (d) =>
        setDevice(
          d.kind === 'kiosk'
            ? { kind: 'ready', storeId: d.storeId, name: d.name }
            : { kind: 'not-paired' },
        ),
      (e: unknown) =>
        setDevice(e instanceof ApiRequestError ? { kind: 'not-paired' } : { kind: 'offline' }),
    );
  }, [online, known]);

  if (device.kind === 'loading' && online) return <p role="status">A carregar…</p>;
  if (device.kind === 'offline' || device.kind === 'loading') {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-8 text-center">
        <h1 className="text-5xl font-bold">{DICTIONARIES.pt.unavailableTitle}</h1>
        <p role="alert" className="text-2xl">
          {DICTIONARIES.pt.unavailable}
          <span className="mt-2 block text-muted-foreground" lang="en">
            {DICTIONARIES.en.unavailable}
          </span>
        </p>
      </main>
    );
  }
  if (device.kind === 'not-paired') {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 p-8">
        <h1 className="text-3xl font-semibold">Quiosque</h1>
        <p>
          Este ecrã ainda não é um quiosque.{' '}
          <Link href="/pair" className="text-primary underline">
            Emparelhar este ecrã
          </Link>{' '}
          e escolher o tipo &quot;Quiosque&quot; na aprovação.
        </p>
      </main>
    );
  }
  return <KioskOrdering storeId={device.storeId} />;
}

function KioskOrdering({ storeId }: { storeId: string }) {
  const [lang, setLang] = useState<Lang>('pt');
  const [phase, setPhase] = useState<Phase>({ kind: 'welcome' });
  const [fulfillment, setFulfillment] = useState<Fulfillment>('take_away');
  const [menu, setMenu] = useState<StoreMenu | null>(null);
  const [menuVersion, setMenuVersion] = useState(0);
  const [menuFailed, setMenuFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newTotal, setNewTotal] = useState<{ total: number; atCounter: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const cartKey = `kiosk:${storeId}`;
  const cart = useCart(cartKey);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const stillThereRef = useRef<HTMLDialogElement>(null);
  const t = DICTIONARIES[lang];
  useWakeLock();
  const online = useOnline();

  // Also reread when the network comes back (a menu that failed, or the old copy).
  useEffect(() => {
    // Offline, the Service Worker answers with the last copy of the menu.
    api.storeMenu(storeId).then(
      (m) => {
        setMenu(m);
        setMenuFailed(false);
      },
      () => setMenuFailed(true),
    );
  }, [storeId, menuVersion, online]);
  // A failed menu read retries every 2 s while there is a network: the `online` event can
  // fire before the network is usable again, and that first read fails (seen in the e2e).
  useEffect(() => {
    if (!menuFailed || !online) return;
    const retry = setTimeout(() => setMenuVersion((v) => v + 1), 2000);
    return () => clearTimeout(retry);
  }, [menuFailed, online, menuVersion]);

  const stream = useEventStream(
    `/api/stores/${storeId}/stream?channels=menu`,
    // Sold-out changes and new menu versions: read the menu again.
    () => setMenuVersion((v) => v + 1),
    () => setMenuVersion((v) => v + 1),
  );
  // Without a connection to the server, orders that cannot be paid are not accepted. The menu stays
  // visible (in memory, or the Service Worker copy), but the pay buttons are disabled.
  // `navigator.onLine` reports a dropped network right away; SSE catches a stopped server with a network.
  const unavailable = !online || menuFailed || stream === 'reconnecting';

  const { clear } = cart;
  const reset = useCallback(() => {
    clear();
    attempt.current = null;
    setError(null);
    setNewTotal(null);
    setLang('pt');
    setFulfillment('take_away');
    setPhase({ kind: 'welcome' });
  }, [clear]);

  // Nobody sees the previous customer's order: 60 s → "Ainda está aí?", 75 s → start.
  const warning = useInactivity(phase.kind !== 'welcome' && phase.kind !== 'done', reset);
  useEffect(() => {
    const dialog = stillThereRef.current;
    if (!dialog) return;
    if (warning && !dialog.open) dialog.showModal();
    if (!warning && dialog.open) dialog.close();
  }, [warning]);

  // The number screen goes back to the start on its own.
  useEffect(() => {
    if (phase.kind !== 'done') return;
    const timer = setTimeout(reset, DONE_RESET_MS);
    return () => clearTimeout(timer);
  }, [phase.kind, reset]);

  function start(chosen: Lang) {
    enterFullscreen(); // needs a user gesture: this touch
    setLang(chosen);
    setPhase({ kind: 'fulfillment' });
  }

  async function placeOrder(atCounter: boolean, expectedTotalCents: number) {
    const body: CreateOrder = {
      items: cart.lines.map((l) => ({
        productId: l.productId,
        optionIds: l.optionIds,
        quantity: l.quantity,
        ...(l.notes ? { notes: l.notes } : {}),
      })),
      fulfillment,
      ...(atCounter ? { payAtCounter: true } : {}),
      expectedTotalCents,
    };
    // A repeated touch (or a network failure) reuses the key: a single order.
    const json = JSON.stringify(body);
    if (attempt.current?.body !== json) attempt.current = { body: json, key: crypto.randomUUID() };

    setPending(true);
    setError(null);
    try {
      const order = await api.createOrder(storeId, body, attempt.current.key);
      cart.clear();
      attempt.current = null;
      if (atCounter) {
        setPhase({ kind: 'done', order, paid: false });
      } else {
        const payment = await api.startPayment(order.id);
        setPhase({ kind: 'paying', order, intentId: payment.intentId, declined: false });
      }
    } catch (e) {
      const total = changedTotal(e);
      if (total !== undefined) setNewTotal({ total, atCounter });
      else setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  async function terminal(outcome: 'approve' | 'decline') {
    if (phase.kind !== 'paying') return;
    setPending(true);
    setError(null);
    try {
      // The simulated terminal is the same provider as online: the webhook decides, not the screen.
      const result = await api.fakeDecision(phase.intentId, { outcome });
      if (result.status === 'succeeded') setPhase({ kind: 'done', order: phase.order, paid: true });
      else setPhase({ ...phase, declined: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  async function retryPayment() {
    if (phase.kind !== 'paying') return;
    setPending(true);
    try {
      const payment = await api.startPayment(phase.order.id);
      setPhase({ ...phase, intentId: payment.intentId, declined: false });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  const currency = menu?.currency ?? 'EUR';

  return (
    <div lang={lang} className="flex min-h-dvh flex-col">
      {unavailable && phase.kind !== 'done' && (
        <p role="alert" className="bg-warning p-4 text-center text-xl font-semibold text-black">
          {t.unavailable}
        </p>
      )}

      {phase.kind === 'welcome' && (
        <main className="flex flex-1 flex-col items-center justify-center gap-10 p-8">
          <h1 className="text-6xl font-bold">{menu?.store.name ?? t.welcome}</h1>
          <p className="text-2xl">
            Escolha o idioma para começar
            <span className="block text-center text-muted-foreground" lang="en">
              Choose your language to start
            </span>
          </p>
          <div className="flex w-full max-w-xl flex-col gap-4">
            <button type="button" onClick={() => start('pt')} className={primary} lang="pt">
              Português
            </button>
            <button type="button" onClick={() => start('en')} className={secondary} lang="en">
              English
            </button>
          </div>
        </main>
      )}

      {phase.kind === 'fulfillment' && (
        <main className="flex flex-1 flex-col items-center justify-center gap-10 p-8">
          <h1 className="text-5xl font-bold">{t.howToEat}</h1>
          <div className="flex w-full max-w-xl flex-col gap-4">
            {(
              [
                ['eat_in', t.eatIn],
                ['take_away', t.takeAway],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`${secondary} min-h-32 text-3xl`}
                onClick={() => {
                  setFulfillment(value);
                  setPhase({ kind: 'ordering' });
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" onClick={reset} className={secondary}>
            {t.startOver}
          </button>
        </main>
      )}

      {phase.kind === 'ordering' && (
        <>
          <header className="flex items-center justify-between gap-4 border-b p-4">
            <h1 className="text-3xl font-bold">{menu?.store.name}</h1>
            <button type="button" onClick={reset} className={secondary}>
              {t.startOver}
            </button>
          </header>
          {menu && (
            <nav aria-label="Categorias" className="border-b p-4">
              <ul className="flex gap-3 overflow-x-auto">
                {menu.categories.map((c) => (
                  <li key={c.id}>
                    <a
                      href={`#kiosk-cat-${c.id}`}
                      className="flex min-h-16 items-center whitespace-nowrap rounded-full border-2 px-6 text-xl"
                    >
                      {c.name}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <main className="flex-1 overflow-y-auto p-4">
            {menu?.categories.map((category) => (
              <section
                key={category.id}
                id={`kiosk-cat-${category.id}`}
                aria-labelledby={`kiosk-cat-${category.id}-title`}
                className="mb-8 scroll-mt-4"
              >
                <h2 id={`kiosk-cat-${category.id}-title`} className="mb-3 text-2xl font-semibold">
                  {category.name}
                </h2>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {category.products.map((product) => (
                    <li key={product.id}>
                      <ProductCard
                        product={product}
                        currency={currency}
                        storeId={storeId}
                        cartKey={cartKey}
                        lang={lang}
                        touch
                        image="top"
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </main>

          <section
            aria-labelledby="kiosk-cart-title"
            className="sticky bottom-0 flex flex-col gap-3 border-t-2 bg-background p-4"
          >
            <h2 id="kiosk-cart-title" className="text-2xl font-semibold">
              {t.yourOrder} ·{' '}
              <span aria-live="polite">{formatMoney(cart.totalCents, currency)}</span>{' '}
              <span className="text-base font-normal text-muted-foreground">{t.vatIncluded}</span>
            </h2>
            {cart.lines.length === 0 ? (
              <p className="text-muted-foreground">{t.emptyCart}</p>
            ) : (
              <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto">
                {cart.lines.map((line) => (
                  <li key={line.key} className="flex items-center gap-3">
                    <span className="flex-1">
                      {line.name}
                      {line.optionNames.length > 0 && (
                        <span className="block text-base text-muted-foreground">
                          {line.optionNames.join(', ')}
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      aria-label={`${t.less}: ${line.name}`}
                      onClick={() =>
                        line.quantity > 1
                          ? cart.setQuantity(line.key, line.quantity - 1)
                          : cart.remove(line.key)
                      }
                      className={`${secondary} w-16 px-0`}
                    >
                      −
                    </button>
                    <span className="w-8 text-center text-xl">{line.quantity}</span>
                    <button
                      type="button"
                      aria-label={`${t.more}: ${line.name}`}
                      disabled={line.quantity >= 20}
                      onClick={() => cart.setQuantity(line.key, line.quantity + 1)}
                      className={`${secondary} w-16 px-0`}
                    >
                      +
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {newTotal && (
              <div
                role="alert"
                className="flex items-center gap-3 rounded-xl border-2 border-warning p-3"
              >
                <p className="flex-1">{t.menuChanged(formatMoney(newTotal.total, currency))}</p>
                <button
                  type="button"
                  className={primary}
                  onClick={() => {
                    const { total, atCounter } = newTotal;
                    setNewTotal(null);
                    void placeOrder(atCounter, total);
                  }}
                >
                  {t.confirm}
                </button>
              </div>
            )}
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={pending || unavailable || cart.lines.length === 0}
                onClick={() => void placeOrder(false, cart.totalCents)}
                className={primary}
              >
                {t.payHere}
              </button>
              <button
                type="button"
                disabled={pending || unavailable || cart.lines.length === 0}
                onClick={() => void placeOrder(true, cart.totalCents)}
                className={secondary}
              >
                {t.payAtCounter}
              </button>
            </div>
          </section>
        </>
      )}

      {phase.kind === 'paying' && (
        <main className="flex flex-1 flex-col items-center justify-center gap-8 p-8">
          <p className="text-xl text-muted-foreground">{t.terminal}</p>
          <h1 className="text-6xl font-bold">
            {formatMoney(phase.order.totalCents, phase.order.currency)}
          </h1>
          {phase.declined && (
            <p role="alert" className="text-center text-2xl text-danger">
              {t.declined}
            </p>
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex w-full max-w-xl flex-col gap-4">
            {phase.declined ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => void retryPayment()}
                className={primary}
              >
                {t.payHere}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void terminal('approve')}
                  className={primary}
                >
                  {t.approve}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void terminal('decline')}
                  className={secondary}
                >
                  {t.decline}
                </button>
              </>
            )}
            <button type="button" onClick={reset} className={secondary}>
              {t.startOver}
            </button>
          </div>
        </main>
      )}

      {phase.kind === 'done' && (
        <main className="flex flex-1 flex-col items-center justify-center gap-8 p-8 text-center">
          <p className="text-3xl">{t.yourNumber}</p>
          <h1 className="text-9xl font-bold">{phase.order.number}</h1>
          <p role="status" className="max-w-xl text-2xl">
            {phase.paid ? t.paidWatchBoard : t.goToCounter}
          </p>
          <button type="button" onClick={reset} className={`${primary} w-full max-w-xl`}>
            {t.done}
          </button>
        </main>
      )}

      <dialog
        ref={stillThereRef}
        aria-labelledby="still-there-title"
        className="m-auto w-full max-w-lg rounded-xl border bg-background p-0 text-foreground backdrop:bg-black/60"
      >
        <form method="dialog" className="flex flex-col gap-6 p-8 text-center">
          <h2 id="still-there-title" className="text-4xl font-bold">
            {t.stillThere}
          </h2>
          <p className="text-xl">{t.stillThereHint}</p>
          <button type="submit" className={primary}>
            {t.continueOrder}
          </button>
        </form>
      </dialog>
    </div>
  );
}
