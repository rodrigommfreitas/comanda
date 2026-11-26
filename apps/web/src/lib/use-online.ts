'use client';

import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/**
 * O browser acha que tem rede? `navigator.onLine` só sabe se há uma rede (Wi-Fi, cabo),
 * não se o servidor responde: por isso os ecrãs juntam-lhe o estado da ligação SSE.
 * No servidor (e na primeira pintura) assume-se que sim, para o HTML ser igual nos dois.
 */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}
