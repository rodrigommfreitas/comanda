'use client';

import { useEffect, useRef, useState } from 'react';
import { Value } from 'typebox/value';
import { StreamEvent } from '@comanda/contract';

export type StreamState = 'connecting' | 'open' | 'reconnecting' | 'closed';

/**
 * One SSE connection per screen (ADR 0001). The native `EventSource` reconnects on its own,
 * and on reconnect it sends `Last-Event-ID` (the last `id:` it received): the server resends
 * what was missed.
 *
 * "Initial state + events" pattern: `onOpen` reads the state over REST on the FIRST open
 * and whenever the server answers `resync` (the missed range is no longer stored).
 * Normal reconnects rely on the resume. Every event is validated against the contract
 * before reaching the screen.
 *
 * `reloadOnReconnect`: for channels the server does not store (pairing), it also rereads
 * on every reconnect.
 */
export function useEventStream(
  url: string | null,
  onEvent: (event: StreamEvent) => void,
  onOpen: () => void,
  options: { reloadOnReconnect?: boolean } = {},
): StreamState {
  const reloadOnReconnect = options.reloadOnReconnect ?? false;
  const [state, setState] = useState<StreamState>('connecting');
  // The callbacks change on every render; the connection must not reopen because of that.
  const handlers = useRef({ onEvent, onOpen });
  useEffect(() => {
    handlers.current = { onEvent, onOpen };
  });

  useEffect(() => {
    if (!url) return;
    // The session cookie (or the order one) goes on its own: it is the same origin.
    const source = new EventSource(url);
    let opened = false;
    source.onopen = () => {
      setState('open');
      if (!opened || reloadOnReconnect) handlers.current.onOpen();
      opened = true;
    };
    source.onerror = () => {
      // CLOSED = the server refused (401/403/404): EventSource does not retry.
      setState(source.readyState === EventSource.CLOSED ? 'closed' : 'reconnecting');
    };
    source.onmessage = (message: MessageEvent<string>) => {
      let data: unknown;
      try {
        data = JSON.parse(message.data);
      } catch {
        return;
      }
      if (!Value.Check(StreamEvent, data)) return;
      // What we missed is no longer stored on the server: reread everything over REST.
      if (data.type === 'resync') handlers.current.onOpen();
      else handlers.current.onEvent(data);
    };
    return () => source.close();
  }, [url, reloadOnReconnect]);

  return state;
}

/** The sentence for a screen reader (and for the kitchen staff) about the connection. */
export const STREAM_STATE_LABEL: Record<StreamState, string> = {
  connecting: 'A ligar…',
  open: 'Ligado em direto',
  reconnecting: 'Ligação perdida: a voltar a ligar…',
  closed: 'Sem acesso a este ecrã',
};
