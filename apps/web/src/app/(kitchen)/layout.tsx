import type { ReactNode } from 'react';

/** Kitchen (KDS): a horizontal monitor, operable with the keyboard alone. */
export default function KitchenLayout({ children }: { children: ReactNode }) {
  return <div className="dark min-h-dvh bg-background text-foreground">{children}</div>;
}
