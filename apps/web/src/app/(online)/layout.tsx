import type { ReactNode } from 'react';

/** Pedido online: telemóvel e computador. O menu será renderizado no servidor. */
export default function OnlineLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh">{children}</div>;
}
