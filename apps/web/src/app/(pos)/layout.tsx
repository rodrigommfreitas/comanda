import type { ReactNode } from 'react';

/** Counter (POS): a tablet or PC at the counter, with keyboard shortcuts. */
export default function PosLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh">{children}</div>;
}
