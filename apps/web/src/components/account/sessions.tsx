'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { SessionInfo } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';

const time = (iso: string) =>
  new Intl.DateTimeFormat('pt-PT', { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(iso),
  );

/** A readable name for the user agent (only a hint: the browser and the system). */
function deviceName(userAgent: string | undefined): string {
  if (!userAgent) return 'Dispositivo desconhecido';
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Chrome\//.test(userAgent)
      ? 'Chrome'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : 'Browser';
  const system = /Android/.test(userAgent)
    ? 'Android'
    : /iPhone|iPad/.test(userAgent)
      ? 'iOS'
      : /Mac OS X/.test(userAgent)
        ? 'macOS'
        : /Windows/.test(userAgent)
          ? 'Windows'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : 'outro sistema';
  return `${browser} em ${system}`;
}

/**
 * My open sessions. Ending a session immediately disconnects whatever is open with it
 * (e.g. the kitchen tablet), and "end all the others" leaves only this one.
 */
export function Sessions() {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    api.sessions().then(
      (list) => !cancelled && setSessions(list.items),
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [version]);

  async function end(session: SessionInfo) {
    setError(null);
    try {
      await api.endSession(session.id);
      if (session.current) router.push('/login');
      else reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function endOthers() {
    setError(null);
    try {
      await api.endOtherSessions();
      reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (!sessions && !error) return <p role="status">A carregar…</p>;
  const others = sessions?.filter((s) => !s.current).length ?? 0;
  return (
    <div className="flex flex-col gap-4">
      {error && <p role="alert">{error}</p>}
      <ul aria-label="Sessões abertas" className="flex flex-col gap-2">
        {sessions?.map((s) => (
          <li
            key={s.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3"
          >
            <span>
              <strong>{deviceName(s.userAgent)}</strong>
              {s.current && <span className="text-success"> · esta sessão</span>}
              <span className="block text-sm text-muted-foreground">Desde {time(s.createdAt)}</span>
            </span>
            <button
              type="button"
              onClick={() => void end(s)}
              className="rounded-md border px-3 py-1 text-sm hover:bg-accent"
            >
              {s.current ? 'Terminar esta sessão' : `Terminar a sessão de ${time(s.createdAt)}`}
            </button>
          </li>
        ))}
      </ul>
      {others > 0 && (
        <button
          type="button"
          onClick={() => void endOthers()}
          className="self-start rounded-md bg-danger px-4 py-2 font-medium text-primary-foreground hover:opacity-90"
        >
          Terminar todas as outras sessões ({others})
        </button>
      )}
    </div>
  );
}
