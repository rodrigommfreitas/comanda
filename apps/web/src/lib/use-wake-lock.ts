'use client';

import { useEffect } from 'react';

/**
 * Wake Lock: the kiosk (or KDS) screen does not turn off by itself. It only exists over
 * HTTPS (Caddy at https://localhost:8443) and the browser releases it when the page is
 * hidden, so it is requested again when the page reappears. Without support, it does nothing.
 */
export function useWakeLock(): void {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(
        (sentinel) => {
          if (cancelled) void sentinel.release();
          else lock = sentinel;
        },
        () => {}, // refused (no HTTPS, battery saving): the kiosk works anyway
      );
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, []);
}

/** Fullscreen: only with a user gesture (the first touch on the kiosk). */
export function enterFullscreen(): void {
  if (document.fullscreenElement || !document.documentElement.requestFullscreen) return;
  document.documentElement.requestFullscreen().catch(() => {});
}
