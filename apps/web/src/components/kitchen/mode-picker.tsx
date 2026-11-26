'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { StationType } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';

/** Este KDS é uma posição (grelhador, sobremesas…) ou a montagem? */
export function ModePicker({ storeId }: { storeId: string }) {
  const [stations, setStations] = useState<StationType[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.stations(storeId).then(
      (list) => !cancelled && setStations(list.items),
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  if (error) return <p role="alert">{error}</p>;
  if (!stations) return <p role="status">A carregar…</p>;
  const link = 'block rounded-lg border p-4 text-lg hover:bg-accent';
  return (
    <nav aria-label="Modo do ecrã" className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">Posição</h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {stations.map((s) => (
          <li key={s.id}>
            <Link href={`/kitchen?store=${storeId}&station=${s.id}`} className={link}>
              {s.name}
            </Link>
          </li>
        ))}
      </ul>
      <h2 className="text-xl font-semibold">Vista de volume</h2>
      <p className="text-muted-foreground">
        Para as posições de stock pronto (ex.: a fritadeira): quanto se pediu de cada produto nos
        últimos minutos, para orientar os lotes.
      </p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {stations.map((s) => (
          <li key={s.id}>
            <Link href={`/kitchen?store=${storeId}&station=${s.id}&mode=volume`} className={link}>
              Volume: {s.name}
            </Link>
          </li>
        ))}
      </ul>
      <h2 className="text-xl font-semibold">Montagem</h2>
      <Link href={`/kitchen?store=${storeId}&mode=assembly`} className={link}>
        Montagem e entrega
      </Link>
    </nav>
  );
}
