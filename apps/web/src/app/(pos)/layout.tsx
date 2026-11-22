import type { ReactNode } from 'react';

/** Caixa (POS): tablet ou PC no balcão, com atalhos de teclado. */
export default function PosLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh">{children}</div>;
}
