'use client';

import { useCallback, useEffect, useState } from 'react';
import type { BoardView, StreamEvent } from '@comanda/contract';
import { ScreenStatus } from '@/components/screens/screen-status';
import { api, errorMessage } from '@/lib/api';
import { announceNumber, beep } from '@/lib/sound';
import { useEventStream } from '@/lib/use-event-stream';
import { cn } from '@comanda/ui/lib/utils';

const HIGHLIGHT_MS = 8_000;

/**
 * The status board (a 16:9 TV, read from 3 metres away). Only numbers, never names: that
 * is what the `board` channel carries. Events apply directly; on (re)connect it rereads everything.
 */
export function BoardScreen({ storeId }: { storeId: string }) {
  const [board, setBoard] = useState<BoardView>({ preparing: [], ready: [] });
  const [highlight, setHighlight] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api.board(storeId).then(setBoard, (e: unknown) => setError(errorMessage(e)));
  }, [storeId]);

  const onEvent = useCallback((event: StreamEvent) => {
    if (event.type !== 'board.update') return;
    const { orderId, number, status } = event.payload;
    setBoard((current) => {
      const preparing = current.preparing.filter((e) => e.orderId !== orderId);
      const ready = current.ready.filter((e) => e.orderId !== orderId);
      if (status === 'preparing') return { preparing: [...preparing, { orderId, number }], ready };
      if (status === 'ready') return { preparing, ready: [{ orderId, number }, ...ready] };
      return { preparing, ready }; // 'gone': collected or cancelled
    });
    if (status === 'ready') {
      setHighlight(orderId);
      beep(990, 300);
      announceNumber(number);
    }
  }, []);

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);

  const state = useEventStream(`/api/stores/${storeId}/stream?channels=board`, onEvent, load);

  return (
    <div className="flex min-h-dvh flex-col">
      <ScreenStatus state={state} title="Estado dos pedidos" />
      {error && <p role="alert">{error}</p>}
      <div className="grid flex-1 grid-cols-2 gap-6 p-6">
        <section aria-labelledby="board-preparing" className="flex flex-col gap-4">
          <h2 id="board-preparing" className="text-5xl font-semibold text-muted-foreground">
            A preparar
          </h2>
          <ul aria-label="Números a preparar" className="flex flex-wrap content-start gap-4">
            {board.preparing.map((e) => (
              <li key={e.orderId} className="text-7xl font-bold tabular-nums">
                {e.number}
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="board-ready" className="flex flex-col gap-4">
          <h2 id="board-ready" className="text-5xl font-semibold text-success">
            Pronto para levantar
          </h2>
          <ul aria-label="Números prontos" className="flex flex-wrap content-start gap-4">
            {board.ready.map((e) => (
              <li
                key={e.orderId}
                className={cn(
                  'rounded-xl px-4 py-2 text-8xl font-bold tabular-nums',
                  e.orderId === highlight
                    ? 'animate-pulse bg-success text-background'
                    : 'text-success',
                )}
              >
                {e.number}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
