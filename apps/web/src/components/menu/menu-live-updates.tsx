'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef } from 'react';
import type { StreamEvent } from '@comanda/contract';
import { useEventStream } from '@/lib/use-event-stream';

/**
 * The online menu is server-rendered. When a product sells out (or a new menu version
 * comes out), the `menu` channel notifies and `router.refresh()` requests the HTML from the
 * server again, without reloading the page or losing the cart or the scroll position.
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
  // On the first open the HTML has just arrived from the server: there is nothing to reread. Afterwards,
  // `onOpen` only runs on `resync` (more was lost than the server keeps): reread.
  const firstOpen = useRef(true);
  const onOpen = useCallback(() => {
    if (firstOpen.current) firstOpen.current = false;
    else router.refresh();
  }, [router]);
  useEventStream(`/api/stores/${storeId}/stream?channels=menu`, onEvent, onOpen);
  return null;
}
