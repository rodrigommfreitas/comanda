import type { ReactNode } from 'react';

/** Quiosque: ecrã tátil vertical, alvos de toque de pelo menos 64 px, sem hover. */
export default function KioskLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh text-lg">{children}</div>;
}
