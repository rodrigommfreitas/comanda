'use client';

import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import type { Order, Ticket, TicketStatus, TicketTransition } from '@comanda/contract';
import { ScreenStatus } from '@/components/screens/screen-status';
import { SoldOutPanel } from '@/components/kitchen/sold-out-panel';
import { api, errorMessage } from '@/lib/api';
import { beep } from '@/lib/sound';
import { useEventStream } from '@/lib/use-event-stream';
import { useWorkerClock } from '@/lib/use-worker-clock';
import { cn } from '@comanda/ui/lib/utils';

/** The station target times (fixed for now; they will become a store setting). */
const WARN_MS = 5 * 60_000;
const LATE_MS = 8 * 60_000;
const UNDO_MS = 60_000;

const COLUMNS: { status: TicketStatus; title: string }[] = [
  { status: 'queued', title: 'Novo' },
  { status: 'in_progress', title: 'Em preparação' },
  { status: 'done', title: 'Feito' },
];

/** Which action moves a ticket from one column to another (drag and drop). */
function actionFor(from: TicketStatus, to: TicketStatus): TicketTransition['action'] | null {
  if (from === 'queued' && to === 'in_progress') return 'start';
  if (from === 'in_progress' && to === 'done') return 'done';
  if (from === 'done' && to === 'in_progress') return 'undo';
  return null;
}

type Card = { order: Order; ticket: Ticket };

/**
 * KDS in station mode. There are three ways to advance, all with native elements:
 * each card's button (touch, mouse, or Tab + Enter with the keyboard alone) and drag and
 * drop between columns. There are no hand-made keyboard shortcuts (rule 13): the keyboard
 * uses the buttons' native behaviour.
 */
export function StationScreen({ storeId, stationId }: { storeId: string; stationId: string }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [stationName, setStationName] = useState('Posição');
  const [error, setError] = useState<string | null>(null);
  const [menuVersion, setMenuVersion] = useState(0);
  const now = useWorkerClock();
  const seen = useRef<Set<string> | null>(null);

  const load = useCallback(() => {
    api.kitchenQueue(storeId, stationId).then(
      (list) => {
        // One beep per new ticket (not on the first load).
        const ids = new Set(list.items.map((o) => o.id));
        if (seen.current && [...ids].some((id) => !seen.current?.has(id))) beep();
        seen.current = ids;
        setOrders(list.items);
      },
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [storeId, stationId]);

  useEffect(() => {
    api.stations(storeId).then(
      (list) => setStationName(list.items.find((s) => s.id === stationId)?.name ?? 'Posição'),
      () => {},
    );
  }, [storeId, stationId]);

  // Every station notice rereads the queue; so does (re)connecting.
  const state = useEventStream(
    `/api/stores/${storeId}/stream?channels=position:${stationId},menu`,
    (event) => {
      // Menu notices (sold out, new version) only refresh the sold-out panel.
      if (event.type === 'product.availability' || event.type === 'menu.published') {
        setMenuVersion((v) => v + 1);
      } else if (event.type !== 'volume.changed') {
        // (`volume.changed` is for the volume view, not for the queue)
        load();
      }
    },
    load,
  );

  async function advance(card: Card, action: TicketTransition['action']) {
    setError(null);
    try {
      await api.advanceTicket(card.order.id, stationId, { action });
    } catch (e) {
      setError(errorMessage(e)); // e.g. 409, another screen already advanced it
    }
    load();
  }

  const cards: Card[] = orders.flatMap((order) => {
    const ticket = order.tickets.find((t) => t.stationTypeId === stationId);
    return ticket ? [{ order, ticket }] : [];
  });

  function onDrop(event: DragEvent<HTMLElement>, to: TicketStatus) {
    event.preventDefault();
    const card = cards.find((c) => c.order.id === event.dataTransfer.getData('text/plain'));
    const action = card ? actionFor(card.ticket.status, to) : null;
    if (card && action) void advance(card, action);
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <ScreenStatus state={state} title={`Cozinha · ${stationName}`} />
      <SoldOutPanel storeId={storeId} refreshKey={menuVersion} />
      <p role="alert" className="min-h-6 px-4 text-danger">
        {error}
      </p>
      <div className="grid flex-1 grid-cols-1 gap-4 p-4 md:grid-cols-3">
        {COLUMNS.map((column) => {
          const inColumn = cards.filter((c) => c.ticket.status === column.status);
          return (
            // Drag and drop is an EXTRA path for mouse and touch. The keyboard equivalent is
            // each card's native button, so the rule does not apply here.
            // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
            <section
              key={column.status}
              aria-labelledby={`col-${column.status}`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => onDrop(e, column.status)}
              className="flex flex-col gap-3 rounded-lg bg-muted/40 p-3"
            >
              <h2 id={`col-${column.status}`} className="text-lg font-semibold">
                {column.title} <span className="text-muted-foreground">({inColumn.length})</span>
              </h2>
              <ul className="flex flex-col gap-3">
                {inColumn.map((card) => (
                  <li key={card.order.id}>
                    <TicketCard card={card} now={now} onAdvance={advance} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function TicketCard({
  card,
  now,
  onAdvance,
}: {
  card: Card;
  now: number;
  onAdvance: (card: Card, action: TicketTransition['action']) => Promise<void>;
}) {
  const { order, ticket } = card;
  // Only the ticket's items: the station's ready-stock items are not made here (volume view).
  const items = order.items.filter((i) => ticket.itemIds.includes(i.id));
  const since = Date.parse(ticket.startedAt ?? order.paidAt ?? order.createdAt);
  const elapsed = Math.max(0, now - since);
  const minutes = Math.floor(elapsed / 60_000);
  const seconds = Math.floor((elapsed % 60_000) / 1000);
  const late = ticket.status !== 'done' && elapsed >= LATE_MS;
  const warn = ticket.status !== 'done' && !late && elapsed >= WARN_MS;
  const canUndo =
    ticket.status === 'done' && ticket.doneAt && now - Date.parse(ticket.doneAt) < UNDO_MS;

  const action: { label: string; action: TicketTransition['action'] } | null =
    ticket.status === 'queued'
      ? { label: 'Começar', action: 'start' }
      : ticket.status === 'in_progress'
        ? { label: 'Feito', action: 'done' }
        : canUndo
          ? { label: 'Desfazer', action: 'undo' }
          : null;

  return (
    // Dragging is an alternative to the card button (see the column).
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <article
      aria-labelledby={`ticket-${order.id}`}
      draggable
      onDragStart={(e) => e.dataTransfer.setData('text/plain', order.id)}
      className={cn(
        'flex flex-col gap-2 rounded-lg border-2 bg-card p-3',
        late ? 'border-danger' : warn ? 'border-warning' : 'border-border',
      )}
    >
      <header className="flex items-baseline justify-between">
        <h3 id={`ticket-${order.id}`} className="text-2xl font-bold">
          {order.number}
        </h3>
        <span className={cn('font-mono text-lg', late && 'text-danger', warn && 'text-warning')}>
          {minutes}:{String(seconds).padStart(2, '0')}
        </span>
      </header>
      <p className="text-sm text-muted-foreground">
        {order.channel === 'online' ? 'Online' : order.channel === 'kiosk' ? 'Quiosque' : 'Balcão'}{' '}
        · {order.fulfillment === 'eat_in' ? 'Comer aqui' : 'Levar'}
      </p>
      <ul className="flex flex-col gap-1">
        {items.map((item) => (
          <li key={item.id}>
            <span className="font-semibold">
              {item.quantity} × {item.name}
            </span>
            {item.options.length > 0 && (
              <span className="block text-sm">{item.options.map((o) => o.name).join(', ')}</span>
            )}
            {item.notes && (
              <strong className="block rounded bg-warning/20 px-1 uppercase">{item.notes}</strong>
            )}
          </li>
        ))}
      </ul>
      {action && (
        <button
          type="button"
          onClick={() => void onAdvance(card, action.action)}
          className={cn(
            'rounded-md px-4 py-3 text-lg font-semibold',
            action.action === 'undo'
              ? 'border hover:bg-accent'
              : 'bg-primary text-primary-foreground hover:bg-primary/90',
          )}
        >
          {action.label} {order.number}
        </button>
      )}
    </article>
  );
}
