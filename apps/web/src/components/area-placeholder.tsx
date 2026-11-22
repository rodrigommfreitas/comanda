import type { ReactNode } from 'react';
import { ApiStatus } from './api-status';

/** Página provisória de cada área, até a funcionalidade existir. */
export function AreaPlaceholder({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <h1 className="text-3xl font-semibold">{title}</h1>
      {children}
      <ApiStatus />
    </main>
  );
}
