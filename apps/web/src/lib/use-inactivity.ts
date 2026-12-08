'use client';

import { useEffect, useRef, useState } from 'react';

/** At 60 s without touches it asks "Ainda está aí?"; at 75 s it starts over (plan, §4.2). */
export const WARN_AFTER_MS = 60_000;
export const RESET_AFTER_MS = 75_000;

/**
 * Kiosk inactivity: any touch, click or key restarts the count from zero.
 * It listens for ACTIVITY on the document (no key is handled: the controls stay native).
 * Two `setTimeout`s are enough here; the Web Worker clock serves the screens with many
 * timers drawing.
 *
 * `warning` turns true at 60 s; `onReset` runs at 75 s. With `enabled` false (e.g. on the
 * start screen, where there is nothing to clear) it does not count.
 */
export function useInactivity(enabled: boolean, onReset: () => void) {
  const [warning, setWarning] = useState(false);
  const resetRef = useRef(onReset);
  useEffect(() => {
    resetRef.current = onReset;
  });

  useEffect(() => {
    if (!enabled) return;
    let warnTimer: ReturnType<typeof setTimeout>;
    let resetTimer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(warnTimer);
      clearTimeout(resetTimer);
      warnTimer = setTimeout(() => setWarning(true), WARN_AFTER_MS);
      resetTimer = setTimeout(() => {
        setWarning(false);
        resetRef.current();
      }, RESET_AFTER_MS);
    };
    const restart = () => {
      setWarning(false);
      schedule();
    };
    const events = ['pointerdown', 'keydown'] as const;
    for (const name of events) document.addEventListener(name, restart, { passive: true });
    schedule();
    return () => {
      clearTimeout(warnTimer);
      clearTimeout(resetTimer);
      for (const name of events) document.removeEventListener(name, restart);
    };
  }, [enabled]);

  // When disabled it never warns (even if a warning was left from an earlier count).
  return enabled && warning;
}
