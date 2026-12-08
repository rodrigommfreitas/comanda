import type { ReactNode } from 'react';

/** Status board: a 16:9 TV, read-only, read from 3 metres away. */
export default function BoardLayout({ children }: { children: ReactNode }) {
  return <div className="dark min-h-dvh bg-background text-foreground">{children}</div>;
}
