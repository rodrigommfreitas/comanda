'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiRequestError, errorMessage, screenUrl } from '@/lib/api';

type StoreOption = { id: string; name: string };
type State =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; stores: StoreOption[] };

/**
 * Escolher a loja de um ecrã (cozinha ou estado). Até haver dispositivos emparelhados,
 * os ecrãs usam a sessão de uma pessoa da loja.
 */
export function StorePicker({ basePath }: { basePath: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Um ecrã emparelhado já sabe a sua loja e o seu modo: vai direto para lá.
      const device = await api.deviceMe().catch(() => null);
      if (device) {
        if (!cancelled) router.replace(screenUrl(device));
        return [];
      }
      const me = await api.me();
      // As lojas onde tenho papel, e todas as das organizações onde tenho papel.
      const fromOrgs = await Promise.all(me.organizations.map((o) => api.listStores(o.id)));
      const all = new Map<string, StoreOption>();
      for (const s of [...me.stores, ...fromOrgs.flatMap((l) => l.items)])
        all.set(s.id, { id: s.id, name: s.name });
      return [...all.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt'));
    })().then(
      (stores) => !cancelled && setState({ kind: 'ready', stores }),
      (e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiRequestError && e.status === 401) setState({ kind: 'anonymous' });
        else setState({ kind: 'error', message: errorMessage(e) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (state.kind === 'loading') return <p role="status">A carregar…</p>;
  if (state.kind === 'error') return <p role="alert">{state.message}</p>;
  if (state.kind === 'anonymous') {
    return (
      <p>
        Este ecrã precisa de ser{' '}
        <Link href="/pair" className="text-primary underline">
          emparelhado
        </Link>{' '}
        com uma loja, ou de uma pessoa da loja que{' '}
        <Link href="/login" className="text-primary underline">
          entre
        </Link>
        .
      </p>
    );
  }
  if (state.stores.length === 0) return <p>Não tem papel em nenhuma loja.</p>;
  return (
    <nav aria-label="Lojas">
      <ul className="flex flex-col gap-2">
        {state.stores.map((s) => (
          <li key={s.id}>
            <Link
              href={`${basePath}?store=${s.id}`}
              className="block rounded-lg border p-4 hover:bg-accent"
            >
              {s.name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
