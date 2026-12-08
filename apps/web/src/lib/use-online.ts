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
 * Does the browser think it is online? `navigator.onLine` only knows whether there is a
 * network (Wi-Fi, cable), not whether the server answers: so the screens add the SSE state.
 * On the server (and on first paint) it assumes yes, so the HTML is the same on both.
 */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}
