'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { DeviceSelf, StreamEvent } from '@comanda/contract';
import { api, ApiRequestError, errorMessage, screenUrl } from '@/lib/api';
import { useEventStream } from '@/lib/use-event-stream';
import { useWorkerClock } from '@/lib/use-worker-clock';

/**
 * O pedido de código em curso, partilhado. Pedir um código NÃO é idempotente: cada
 * pedido cria um emparelhamento e troca o cookie. Em desenvolvimento, o StrictMode do
 * React monta o ecrã duas vezes; com dois pedidos, o cookie podia ficar com um
 * emparelhamento e o ecrã mostrar o código do outro (o gerente aprovava um código que
 * este ecrã nunca reclamaria). Partilhando o pedido em curso, há um só.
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
 * Um ecrã por emparelhar (plano, §3): mostra o código em grande e espera, em direto,
 * que o gerente o aprove. Depois reclama a SUA credencial e vai para o ecrã certo.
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
    // Já é um ecrã emparelhado? Então não precisa de código.
    api.deviceMe().then(
      (device) => setState({ kind: 'paired', device }),
      () => newCode(),
    );
  }, [newCode]);

  /** Tenta reclamar a credencial. 409 = ainda não aprovado: continua à espera. */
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
  // Ao (re)ligar também se tenta: se o gerente aprovou ANTES de a ligação abrir, o
  // evento perdeu-se, mas a aprovação está lá (o padrão "estado por REST ao ligar").
  // O canal do emparelhamento não se guarda no servidor (não há retoma): a cada
  // (re)ligação tenta-se reclamar, para não perder uma aprovação feita entretanto.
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
