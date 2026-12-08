import type { ReactNode } from 'react';

/** Backoffice: shows what the effective permissions allow. */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh">{children}</div>;
}
