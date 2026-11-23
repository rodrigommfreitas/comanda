'use client';

import { useEffect, useRef, useState } from 'react';

/** Aos 60 s sem toques pergunta "Ainda está aí?"; aos 75 s recomeça (plano, §4.2). */
export const WARN_AFTER_MS = 60_000;
export const RESET_AFTER_MS = 75_000;

/**
 * Inatividade do quiosque: qualquer toque, clique ou tecla volta a contar do zero.
 * Ouve-se a ATIVIDADE no documento (não se trata nenhuma tecla: os controlos continuam
 * a ser nativos). Dois `setTimeout` chegam aqui; o relógio no Web Worker serve os ecrãs
 * com muitos temporizadores a desenhar.
 *
 * `warning` fica a true aos 60 s; `onReset` corre aos 75 s. Com `enabled` a false (ex.:
 * no ecrã inicial, onde não há nada a apagar) não conta.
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

  // Desligado, nunca avisa (mesmo que o aviso tenha ficado de uma contagem anterior).
  return enabled && warning;
}
