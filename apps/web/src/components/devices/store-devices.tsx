'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Device, DeviceKind, StationType } from '@comanda/contract';
import { Field, FormError, SubmitButton } from '@/components/form';
import { api, errorMessage } from '@/lib/api';

const KIND_LABEL: Record<DeviceKind, string> = {
  kiosk: 'Quiosque',
  kds_station: 'Cozinha: posição',
  kds_assembly: 'Cozinha: montagem',
  board: 'Ecrã de estado',
};

/** Os ecrãs emparelhados de uma loja: emparelhar pelo código, ver e revogar. */
export function StoreDevices({ storeId }: { storeId: string }) {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [stations, setStations] = useState<StationType[]>([]);
  const [kind, setKind] = useState<DeviceKind>('board');
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    api.devices(storeId).then(
      (list) => !cancelled && setDevices(list.items),
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [storeId, version]);

  useEffect(() => {
    api.stations(storeId).then(
      (list) => setStations(list.items),
      () => {},
    );
  }, [storeId]);

  async function onPair(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const stationTypeIds = data.getAll('station').map(String);
    setError(null);
    try {
      await api.approveDevice(storeId, {
        userCode: String(data.get('userCode')),
        kind,
        name: String(data.get('name')),
        ...(kind === 'kds_station' ? { stationTypeIds } : {}),
      });
      form.reset();
      setKind('board');
      reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function revoke(device: Device) {
    setError(null);
    try {
      await api.revokeDevice(storeId, device.id);
      reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {devices && devices.length > 0 && (
        <ul aria-label="Dispositivos emparelhados" className="flex flex-col gap-2">
          {devices.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2"
            >
              <span>
                <strong>{d.name}</strong> · {KIND_LABEL[d.kind]}
                <span className="block text-sm text-muted-foreground">
                  {d.claimed
                    ? d.lastSeenAt
                      ? `Visto pela última vez: ${new Date(d.lastSeenAt).toLocaleString('pt-PT')}`
                      : 'Emparelhado'
                    : 'À espera de o ecrã reclamar a credencial'}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void revoke(d)}
                className="rounded-md border px-3 py-1 text-sm text-danger hover:bg-accent"
              >
                Revogar {d.name}
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={onPair} className="flex flex-col gap-3 rounded-md border p-3">
        <p className="text-sm text-muted-foreground">
          Abra <code>/pair</code> no ecrã a emparelhar e introduza aqui o código que ele mostra.
        </p>
        <Field
          label="Código do ecrã"
          name="userCode"
          required
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
        />
        <Field
          label="Nome do ecrã"
          name="name"
          required
          maxLength={60}
          placeholder="ex.: TV da sala"
        />
        <label className="flex flex-col gap-1 text-sm font-medium">
          Tipo
          <select
            value={kind}
            onChange={(e) => {
              const value = Object.keys(KIND_LABEL).find((k) => k === e.target.value);
              if (
                value === 'kiosk' ||
                value === 'kds_station' ||
                value === 'kds_assembly' ||
                value === 'board'
              ) {
                setKind(value);
              }
            }}
            className="rounded-md border border-input bg-background px-3 py-2 text-base font-normal"
          >
            {Object.entries(KIND_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {kind === 'kds_station' && (
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium">Posições deste ecrã</legend>
            {stations.map((s) => (
              <label key={s.id} className="flex items-center gap-2">
                <input type="checkbox" name="station" value={s.id} /> {s.name}
              </label>
            ))}
          </fieldset>
        )}
        <FormError message={error} />
        <SubmitButton>Emparelhar</SubmitButton>
      </form>
    </div>
  );
}
