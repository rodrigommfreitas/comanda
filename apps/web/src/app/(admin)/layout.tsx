import type { ReactNode } from 'react';

/** Backoffice: mostra o que as permissões efetivas permitem. */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh">{children}</div>;
}
