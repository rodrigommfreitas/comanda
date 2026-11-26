import type { ReactNode } from 'react';
import { ServiceWorkerRegistration } from '@/components/pwa/service-worker';

/** Quiosque: ecrã tátil vertical, alvos de toque de pelo menos 64 px, sem hover. */
export default function KioskLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh text-lg">
      {children}
      <ServiceWorkerRegistration />
    </div>
  );
}
