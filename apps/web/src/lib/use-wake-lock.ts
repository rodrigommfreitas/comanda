'use client';

import { useEffect } from 'react';

/**
 * Wake Lock: o ecrã do quiosque (ou do KDS) não se apaga sozinho. Só existe em HTTPS (o
 * Caddy em https://localhost:8443) e o browser larga-o quando a página fica escondida,
 * por isso volta a pedir-se quando ela reaparece. Sem suporte, não faz nada.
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
        () => {}, // recusado (sem HTTPS, poupança de bateria): o quiosque funciona na mesma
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

/** Ecrã inteiro: só com um gesto do utilizador (o primeiro toque no quiosque). */
export function enterFullscreen(): void {
  if (document.fullscreenElement || !document.documentElement.requestFullscreen) return;
  document.documentElement.requestFullscreen().catch(() => {});
}
