'use client';

import { useEffect, useState } from 'react';

/**
 * The current time, from a Web Worker every second. With 40 cards, each with its own
 * timer, a single clock off the main thread keeps the interface smooth.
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
