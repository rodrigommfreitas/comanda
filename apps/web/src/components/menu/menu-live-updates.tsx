'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef } from 'react';
import type { StreamEvent } from '@comanda/contract';
import { useEventStream } from '@/lib/use-event-stream';

/**
 * O menu online é renderizado no servidor. Quando um produto esgota (ou sai uma versão
 * nova do menu), o canal `menu` avisa e `router.refresh()` volta a pedir o HTML ao
 * servidor, sem recarregar a página nem perder o carrinho nem o scroll.
 */
export function MenuLiveUpdates({ storeId }: { storeId: string }) {
  const router = useRouter();
  const onEvent = useCallback(
    (event: StreamEvent) => {
      if (event.type === 'product.availability' || event.type === 'menu.published')
        router.refresh();
    },
    [router],
  );
  // Na primeira abertura o HTML acabou de chegar do servidor: não há nada a reler. Depois,
  // `onOpen` só corre com `resync` (perdeu-se mais do que o servidor guarda): relê-se.
  const firstOpen = useRef(true);
  const onOpen = useCallback(() => {
    if (firstOpen.current) firstOpen.current = false;
    else router.refresh();
  }, [router]);
  useEventStream(`/api/stores/${storeId}/stream?channels=menu`, onEvent, onOpen);
  return null;
}
