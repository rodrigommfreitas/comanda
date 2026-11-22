import type { ReactNode } from 'react';

/** Cozinha (KDS): monitor horizontal, operável só com o teclado. */
export default function KitchenLayout({ children }: { children: ReactNode }) {
  return <div className="dark min-h-dvh bg-background text-foreground">{children}</div>;
}
