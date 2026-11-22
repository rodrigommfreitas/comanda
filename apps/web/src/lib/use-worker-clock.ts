'use client';

import { useEffect, useState } from 'react';

/**
 * A hora atual, vinda de um Web Worker a cada segundo. Com 40 cartões, cada um com o
 * seu temporizador, um só relógio fora da thread principal mantém a interface fluida.
 */
export function useWorkerClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const worker = new Worker('/clock-worker.js');
    worker.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'number') setNow(event.data);
    };
    return () => worker.terminate();
  }, []);
  return now;
}
