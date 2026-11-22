import type { ReactNode } from 'react';

/** Ecrã de estado: TV 16:9, só leitura, lido a 3 metros. */
export default function BoardLayout({ children }: { children: ReactNode }) {
  return <div className="dark min-h-dvh bg-background text-foreground">{children}</div>;
}
