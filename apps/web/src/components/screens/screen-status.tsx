'use client';

import { useState } from 'react';
import { enableSound } from '@/lib/sound';
import { STREAM_STATE_LABEL, type StreamState } from '@/lib/use-event-stream';
import { cn } from '@comanda/ui/lib/utils';

/** An operational screen's status line: the live connection and the sound button. */
export function ScreenStatus({ state, title }: { state: StreamState; title: string }) {
  const [soundOn, setSoundOn] = useState(false);
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b px-4 py-2">
      <h1 className="text-xl font-semibold">{title}</h1>
      <div className="flex items-center gap-4 text-sm">
        <p role="status" className={cn(state === 'open' ? 'text-success' : 'text-warning')}>
          {STREAM_STATE_LABEL[state]}
        </p>
        {!soundOn && (
          <button
            type="button"
            onClick={() => {
              enableSound();
              setSoundOn(true);
            }}
            className="rounded-md border px-3 py-1 hover:bg-accent"
          >
            Ativar som
          </button>
        )}
      </div>
    </header>
  );
}
