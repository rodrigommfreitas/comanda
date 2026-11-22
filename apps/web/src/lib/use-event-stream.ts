'use client';

import { useEffect, useRef, useState } from 'react';
import { Value } from 'typebox/value';
import { StreamEvent } from '@comanda/contract';

export type StreamState = 'connecting' | 'open' | 'reconnecting' | 'closed';

/**
 * Uma ligação SSE por ecrã (ADR 0001). O `EventSource` nativo volta a ligar sozinho.
 *
 * Padrão "estado inicial + eventos": a cada (re)ligação, `onOpen` volta a ler o estado
 * por REST (assim não se perde nada enquanto a ligação esteve em baixo), e cada evento
 * é validado contra o contrato antes de chegar ao ecrã.
 */
export function useEventStream(
  url: string | null,
  onEvent: (event: StreamEvent) => void,
  onOpen: () => void,
): StreamState {
  const [state, setState] = useState<StreamState>('connecting');
  // As callbacks mudam a cada render; a ligação não deve reabrir por isso.
  const handlers = useRef({ onEvent, onOpen });
  useEffect(() => {
    handlers.current = { onEvent, onOpen };
  });

  useEffect(() => {
    if (!url) return;
    // O cookie de sessão (ou o do pedido) vai sozinho: é a mesma origem.
    const source = new EventSource(url);
    source.onopen = () => {
      setState('open');
      handlers.current.onOpen();
    };
    source.onerror = () => {
      // CLOSED = o servidor recusou (401/403/404): o EventSource não volta a tentar.
      setState(source.readyState === EventSource.CLOSED ? 'closed' : 'reconnecting');
    };
    source.onmessage = (message: MessageEvent<string>) => {
      let data: unknown;
      try {
        data = JSON.parse(message.data);
      } catch {
        return;
      }
      if (Value.Check(StreamEvent, data)) handlers.current.onEvent(data);
    };
    return () => source.close();
  }, [url]);

  return state;
}

/** A frase para um leitor de ecrã (e para quem está na cozinha) sobre a ligação. */
export const STREAM_STATE_LABEL: Record<StreamState, string> = {
  connecting: 'A ligar…',
  open: 'Ligado em direto',
  reconnecting: 'Ligação perdida: a voltar a ligar…',
  closed: 'Sem acesso a este ecrã',
};
