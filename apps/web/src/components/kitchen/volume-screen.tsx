'use client';

import { useCallback, useEffect, useState } from 'react';
import type { StationVolume } from '@comanda/contract';
import { ScreenStatus } from '@/components/screens/screen-status';
import { api, errorMessage } from '@/lib/api';
import { useEventStream } from '@/lib/use-event-stream';
import { useWorkerClock } from '@/lib/use-worker-clock';

/** A janela "anda" sozinha: sem pedidos novos, os números descem. Relê a cada 30 s. */
const REFRESH_MS = 30_000;

/**
 * A vista de volume de uma posição de stock pronto (plano, §4.4): quantas unidades de
 * cada produto se pediram nos últimos 10 minutos (o próximo lote) e na última hora (o
 * ritmo). Só leitura. Lê por REST a cada aviso `volume.changed` e a cada 30 s.
 */
export function VolumeScreen({ storeId, stationId }: { storeId: string; stationId: string }) {
  const [volume, setVolume] = useState<StationVolume | null>(null);
  const [stationName, setStationName] = useState('Posição');
  const [error, setError] = useState<string | null>(null);
  const now = useWorkerClock();
  const tick = Math.floor(now / REFRESH_MS);

  const load = useCallback(() => {
    api.stationVolume(storeId, stationId).then(
      (v) => {
        setVolume(v);
        setError(null);
      },
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [storeId, stationId]);

  useEffect(() => {
    api.stations(storeId).then(
      (list) => setStationName(list.items.find((s) => s.id === stationId)?.name ?? 'Posição'),
      () => {},
    );
  }, [storeId, stationId]);

  // A cada 30 s (o relógio do Web Worker, como os temporizadores do KDS).
  useEffect(() => {
    load();
  }, [load, tick]);

  const state = useEventStream(
    `/api/stores/${storeId}/stream?channels=position:${stationId}`,
    (event) => {
      if (event.type === 'volume.changed') load();
    },
    load,
  );

  const updated = volume
    ? new Date(volume.generatedAt).toLocaleTimeString('pt-PT', { timeStyle: 'medium' })
    : null;
  return (
    <div className="flex min-h-dvh flex-col">
      <ScreenStatus state={state} title={`Volume · ${stationName}`} />
      <p role="alert" className="min-h-6 px-4 text-danger">
        {error}
      </p>
      <main className="flex flex-1 flex-col gap-4 p-4">
        {!volume && <p role="status">A carregar…</p>}
        {volume && volume.items.length === 0 && (
          <p className="text-xl text-muted-foreground">
            Nenhum produto de stock desta posição foi pedido na última hora.
          </p>
        )}
        {volume && volume.items.length > 0 && (
          <ul
            aria-label={`Pedido nos últimos ${volume.recentMinutes} minutos`}
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            {volume.items.map((item) => (
              <li
                key={item.productId}
                className="flex flex-col gap-2 rounded-lg border bg-card p-6"
              >
                <h2 className="text-2xl font-semibold">{item.name}</h2>
                <p className="flex items-baseline gap-2">
                  <span className="text-7xl font-bold tabular-nums">{item.recent}</span>
                  <span className="text-lg text-muted-foreground">
                    nos últimos {volume.recentMinutes} min
                  </span>
                </p>
                <p className="text-lg text-muted-foreground">
                  <span className="tabular-nums">{item.window}</span> na última hora
                </p>
              </li>
            ))}
          </ul>
        )}
        {updated && (
          <p className="mt-auto text-sm text-muted-foreground">
            Pedidos pagos, sem os anulados. Atualizado às {updated}.
          </p>
        )}
      </main>
    </div>
  );
}
