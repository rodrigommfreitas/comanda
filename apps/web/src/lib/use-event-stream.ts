'use client';

import { useEffect, useRef, useState } from 'react';
import { Value } from 'typebox/value';
import { StreamEvent } from '@comanda/contract';

export type StreamState = 'connecting' | 'open' | 'reconnecting' | 'closed';

/**
 * Uma ligação SSE por ecrã (ADR 0001). O `EventSource` nativo volta a ligar sozinho, e ao
 * religar envia `Last-Event-ID` (o último `id:` que recebeu): o servidor reenvia o que
 * faltou.
 *
 * Padrão "estado inicial + eventos": `onOpen` lê o estado por REST na PRIMEIRA abertura
 * e sempre que o servidor responde `resync` (o intervalo perdido já não está guardado).
 * Nas religações normais confia-se na retoma. Cada evento é validado contra o contrato
 * antes de chegar ao ecrã.
 *
 * `reloadOnReconnect`: para canais que o servidor não guarda (o emparelhamento), relê
 * também a cada religação.
 */
export function useEventStream(
  url: string | null,
  onEvent: (event: StreamEvent) => void,
  onOpen: () => void,
  options: { reloadOnReconnect?: boolean } = {},
): StreamState {
  const reloadOnReconnect = options.reloadOnReconnect ?? false;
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
    let opened = false;
    source.onopen = () => {
      setState('open');
      if (!opened || reloadOnReconnect) handlers.current.onOpen();
      opened = true;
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
      if (!Value.Check(StreamEvent, data)) return;
      // O que perdemos já não está guardado no servidor: relê-se tudo por REST.
      if (data.type === 'resync') handlers.current.onOpen();
      else handlers.current.onEvent(data);
    };
    return () => source.close();
  }, [url, reloadOnReconnect]);

  return state;
}

/** A frase para um leitor de ecrã (e para quem está na cozinha) sobre a ligação. */
export const STREAM_STATE_LABEL: Record<StreamState, string> = {
  connecting: 'A ligar…',
  open: 'Ligado em direto',
  reconnecting: 'Ligação perdida: a voltar a ligar…',
  closed: 'Sem acesso a este ecrã',
};
