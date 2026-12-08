'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { DeviceSelf, StreamEvent } from '@comanda/contract';
import { api, ApiRequestError, errorMessage, screenUrl } from '@/lib/api';
import { useEventStream } from '@/lib/use-event-stream';
import { useWorkerClock } from '@/lib/use-worker-clock';

/**
 * The code request in progress, shared. Asking for a code is NOT idempotent: each request
 * creates a pairing and swaps the cookie. In development, React's StrictMode mounts the
 * screen twice; with two requests, the cookie could end up with one pairing and the
 * screen show the other's code (the manager would approve a code this screen would never
 * claim). Sharing the request in progress, there is only one.
 */
let inFlight: ReturnType<typeof api.startPairing> | null = null;
function startPairingOnce() {
  inFlight ??= api.startPairing().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

type State =
  | { kind: 'checking' }
  | { kind: 'paired'; device: DeviceSelf }
  | { kind: 'waiting'; userCode: string; expiresAt: number }
  | { kind: 'error'; message: string };

/**
 * An unpaired screen (plan, §3): shows the code in large type and waits, live, for the
 * manager to approve it. Then it claims ITS credential and goes to the right screen.
 */
export function PairingScreen() {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'checking' });
  const now = useWorkerClock();

  const newCode = useCallback(() => {
    startPairingOnce().then(
      (p) =>
        setState({ kind: 'waiting', userCode: p.userCode, expiresAt: Date.parse(p.expiresAt) }),
      (e: unknown) => setState({ kind: 'error', message: errorMessage(e) }),
    );
  }, []);

  useEffect(() => {
    // Already a paired screen? Then it needs no code.
    api.deviceMe().then(
      (device) => setState({ kind: 'paired', device }),
      () => newCode(),
    );
  }, [newCode]);

  /** Tries to claim the credential. 409 = not approved yet: keep waiting. */
  const tryClaim = useCallback(() => {
    api.claimPairing().then(
      (device) => router.replace(screenUrl(device)),
      (e: unknown) => {
        if (e instanceof ApiRequestError && e.status === 409) return;
        setState({ kind: 'error', message: errorMessage(e) });
      },
    );
  }, [router]);

  const onEvent = useCallback(
    (event: StreamEvent) => {
      if (event.type === 'pairing.approved') tryClaim();
    },
    [tryClaim],
  );
  const waiting = state.kind === 'waiting';
  // It also tries on (re)connect: if the manager approved BEFORE the connection opened, the
  // event was lost, but the approval is there (the "state over REST on connect" pattern).
  // The pairing channel is not stored on the server (no resume): on every (re)connect
  // it tries to claim, so as not to miss an approval made meanwhile.
  useEventStream(waiting ? '/api/devices/pairings/stream' : null, onEvent, tryClaim, {
    reloadOnReconnect: true,
  });

  if (state.kind === 'checking') return <p role="status">A preparar…</p>;
  if (state.kind === 'error') {
    return (
      <div className="flex flex-col items-center gap-4">
        <p role="alert">{state.message}</p>
        <button
          type="button"
          onClick={newCode}
          className="rounded-md border px-4 py-2 hover:bg-accent"
        >
          Pedir um código novo
        </button>
      </div>
    );
  }
  if (state.kind === 'paired') {
    return (
      <p className="text-center">
        Este ecrã já está emparelhado como <strong>{state.device.name}</strong>.{' '}
        <Link href={screenUrl(state.device)} className="text-primary underline">
          Abrir o ecrã
        </Link>
      </p>
    );
  }

  const left = Math.max(0, state.expiresAt - now);
  const expired = left === 0;
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <p className="text-2xl">No backoffice, em Dispositivos, introduza este código:</p>
      <p
        aria-label={`Código ${state.userCode.split('').join(' ')}`}
        className="font-mono text-8xl font-bold tracking-[0.3em]"
      >
        {state.userCode}
      </p>
      <p role="status" className="text-lg text-muted-foreground">
        {expired
          ? 'O código expirou.'
          : `Válido mais ${Math.floor(left / 60_000)}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, '0')}. À espera da aprovação…`}
      </p>
      {expired && (
        <button
          type="button"
          onClick={newCode}
          className="rounded-md border px-4 py-2 hover:bg-accent"
        >
          Pedir um código novo
        </button>
      )}
    </div>
  );
}
