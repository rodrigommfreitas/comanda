import type { ReactNode } from 'react';
import { ServiceWorkerRegistration } from '@/components/pwa/service-worker';

/** Pedido online: telemóvel e computador. O menu será renderizado no servidor. */
export default function OnlineLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      {children}
      <ServiceWorkerRegistration />
    </div>
  );
}
