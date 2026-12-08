import type { ReactNode } from 'react';
import { ServiceWorkerRegistration } from '@/components/pwa/service-worker';

/** Online ordering: phone and computer. The menu is server-rendered. */
export default function OnlineLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      {children}
      <ServiceWorkerRegistration />
    </div>
  );
}
