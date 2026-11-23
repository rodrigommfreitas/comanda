'use client';

import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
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
  useEventStream(`/api/stores/${storeId}/stream?channels=menu`, onEvent, () => {});
  return null;
}
