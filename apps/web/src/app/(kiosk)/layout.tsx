import type { ReactNode } from 'react';
import { ServiceWorkerRegistration } from '@/components/pwa/service-worker';

/** Kiosk: a vertical touch screen, touch targets of at least 64 px, no hover. */
export default function KioskLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh text-lg">
      {children}
      <ServiceWorkerRegistration />
    </div>
  );
}
