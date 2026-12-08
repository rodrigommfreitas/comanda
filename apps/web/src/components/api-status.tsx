'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

type Status = { kind: 'loading' } | { kind: 'ok'; uptime: number } | { kind: 'error' };

/** Shows whether the API answers, through the same origin (`/api/health`). Proves the browser → proxy → API path. */
export function ApiStatus() {
  const [status, setStatus] = useState<Status>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    api
      .health()
      .then((h) => setStatus({ kind: 'ok', uptime: h.uptime }))
      .catch(() => {
        if (!controller.signal.aborted) setStatus({ kind: 'error' });
      });
    return () => controller.abort();
  }, []);

  return (
    <p role="status" className="text-sm text-muted-foreground">
      {status.kind === 'loading' && 'A contactar a API…'}
      {status.kind === 'ok' && (
        <>
          API: <span className="font-medium text-success">ok</span> (há {Math.round(status.uptime)}{' '}
          s)
        </>
      )}
      {status.kind === 'error' && <span className="font-medium text-danger">API indisponível</span>}
    </p>
  );
}
