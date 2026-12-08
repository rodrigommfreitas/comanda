'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { MenuDiff, MenuVersionStatus, MenuVersionSummary, Store } from '@comanda/contract';
import { api, ApiRequestError, errorMessage } from '@/lib/api';
import { DiffView } from './diff-view';

const button = 'rounded-md border px-3 py-1 text-sm hover:bg-accent disabled:opacity-50';
const primary =
  'self-start rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50';

const STATUS_LABEL: Record<MenuVersionStatus, string> = {
  active: 'Em vigor',
  scheduled: 'Agendada',
  past: 'Anterior',
  cancelled: 'Cancelada',
};

/** "sábado, 1 de fevereiro de 2027, 06:00", in the viewer's local time. */
const when = (iso: string) =>
  new Intl.DateTimeFormat('pt-PT', { dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso));

/** The value of an <input type="datetime-local"> for an instant (in local time). */
function localInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Publishing (now or scheduled) and the versions: compare with the active one, preview,
 * cancel a schedule and restore an old version. Versions never change: "changing" a
 * scheduled one means cancelling it and publishing another.
 */
export function VersionsSection({
  orgId,
  versions,
  stores,
  currency,
  onChange,
}: {
  orgId: string;
  versions: MenuVersionSummary[];
  stores: Store[];
  currency: string;
  onChange: () => void;
}) {
  const [diff, setDiff] = useState<{ title: string; diff: MenuDiff } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ message: string; details: string[] } | null>(null);
  const [cancelling, setCancelling] = useState<MenuVersionSummary | null>(null);
  const firstStore = stores.find((s) => s.priceListId) ?? stores[0];

  function fail(e: unknown) {
    setProblem({
      message: e instanceof ApiRequestError ? e.message : errorMessage(e),
      details: e instanceof ApiRequestError ? (e.body?.details ?? []).map((d) => d.message) : [],
    });
  }

  async function compare(title: string, from: string, to: string) {
    setProblem(null);
    try {
      setDiff({ title, diff: await api.menuDiff(orgId, from, to) });
    } catch (e) {
      fail(e);
    }
  }

  async function restore(version: MenuVersionSummary) {
    setProblem(null);
    setMessage(null);
    try {
      await api.restoreVersion(orgId, version.id);
      setMessage(`Reposta a versão de ${when(version.effectiveFrom)}: já está nas lojas.`);
      onChange();
    } catch (e) {
      fail(e);
    }
  }

  const preview = (version: string) =>
    firstStore
      ? `/admin/catalog/preview?org=${orgId}&store=${firstStore.id}&version=${version}`
      : null;
  const draftPreview = preview('draft');

  return (
    <>
      <p className="text-sm text-muted-foreground">
        Publicar cria uma versão imutável do catálogo e dos preços. Pode entrar em vigor já ou a uma
        hora marcada (ex.: preços novos a 1 de fevereiro, às 06:00). As versões antigas ficam no
        histórico e podem ser repostas.
      </p>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={button}
          onClick={() => void compare('O que muda se publicar o rascunho', 'active', 'draft')}
        >
          O que muda
        </button>
        {draftPreview && (
          <Link href={draftPreview} className={`${button} inline-flex items-center`}>
            Pré-visualizar o rascunho
          </Link>
        )}
      </div>

      <PublishForm
        orgId={orgId}
        onPublished={(text) => {
          setProblem(null);
          setMessage(text);
          onChange();
        }}
        onError={(e) => {
          setMessage(null);
          fail(e);
        }}
      />

      <div role="status">{message && <p className="text-success">{message}</p>}</div>
      {problem && (
        <div role="alert" className="flex flex-col gap-1 text-danger">
          <p>{problem.message}</p>
          {problem.details.length > 0 && (
            <ul className="list-disc pl-6 text-sm">
              {problem.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {diff && (
        <section aria-labelledby="diff-title" className="flex flex-col gap-2 rounded-md border p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 id="diff-title" className="font-medium">
              {diff.title}
            </h3>
            <button type="button" className={button} onClick={() => setDiff(null)}>
              Fechar a comparação
            </button>
          </div>
          <DiffView diff={diff.diff} currency={currency} />
        </section>
      )}

      <h3 className="font-medium">Versões</h3>
      {versions.length === 0 ? (
        <p className="text-muted-foreground">Nada publicado ainda.</p>
      ) : (
        <ol aria-label="Versões publicadas" className="flex flex-col gap-2">
          {versions.map((v) => {
            const label = when(v.effectiveFrom);
            const link = preview(v.id);
            return (
              <li
                key={v.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background p-2 text-sm"
              >
                <span className="flex flex-col">
                  <span>
                    <strong>{STATUS_LABEL[v.status]}</strong>
                    {v.status === 'scheduled' ? ' para ' : ' · '}
                    {label}
                  </span>
                  <span className="text-muted-foreground">
                    {v.productCount} produtos
                    {v.restoredFrom && ' · reposta a partir de uma versão anterior'}
                  </span>
                </span>
                <span className="flex flex-wrap gap-2">
                  {v.status !== 'active' && v.status !== 'cancelled' && (
                    <button
                      type="button"
                      className={button}
                      onClick={() =>
                        void compare(
                          v.status === 'scheduled'
                            ? `O que muda às ${label}`
                            : `Da versão de ${label} para a em vigor`,
                          v.status === 'scheduled' ? 'active' : v.id,
                          v.status === 'scheduled' ? v.id : 'active',
                        )
                      }
                    >
                      Comparar<span className="sr-only"> a versão de {label}</span>
                    </button>
                  )}
                  {link && v.status !== 'active' && (
                    <Link href={link} className={`${button} inline-flex items-center`}>
                      Pré-visualizar<span className="sr-only"> a versão de {label}</span>
                    </Link>
                  )}
                  {v.status === 'scheduled' && (
                    <button
                      type="button"
                      className={`${button} text-danger`}
                      onClick={() => setCancelling(v)}
                    >
                      Cancelar o agendamento<span className="sr-only"> de {label}</span>
                    </button>
                  )}
                  {v.status === 'past' && (
                    <button type="button" className={button} onClick={() => void restore(v)}>
                      Repor<span className="sr-only"> a versão de {label}</span>
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      <CancelDialog
        orgId={orgId}
        version={cancelling}
        onClose={() => setCancelling(null)}
        onCancelled={() => {
          setMessage('Agendamento cancelado: as lojas continuam com a versão em vigor.');
          onChange();
        }}
      />
    </>
  );
}

/**
 * When it takes effect: "Agora" or "Agendar para" a LOCAL date and time. The browser
 * converts it to an instant (ISO, in UTC) before sending: the server does not need to know
 * the publisher's time zone, and the page says which one was used.
 */
function PublishForm({
  orgId,
  onPublished,
  onError,
}: {
  orgId: string;
  onPublished: (message: string) => void;
  onError: (error: unknown) => void;
}) {
  const [mode, setMode] = useState<'now' | 'scheduled'>('now');
  const [pending, setPending] = useState(false);
  const hintId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const local = String(new FormData(event.currentTarget).get('effectiveFrom') ?? '');
    setPending(true);
    try {
      if (mode === 'scheduled') {
        // "2027-02-01T06:00" without a time zone is read as LOCAL time by `Date`.
        const effectiveFrom = new Date(local).toISOString();
        const v = await api.publishMenu(orgId, { effectiveFrom });
        onPublished(`Agendada para ${when(v.effectiveFrom)}. Até lá, as lojas não mudam.`);
      } else {
        const v = await api.publishMenu(orgId);
        onPublished(`Publicado: ${v.productCount} produtos já estão nas lojas.`);
      }
    } catch (e) {
      onError(e);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-3 rounded-md border p-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">Quando entra em vigor</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="when"
            checked={mode === 'now'}
            onChange={() => setMode('now')}
          />
          Agora
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="when"
            checked={mode === 'scheduled'}
            onChange={() => setMode('scheduled')}
          />
          Agendar
        </label>
      </fieldset>
      {/* Only shown after choosing "Agendar", already in the browser: the time zone and the minimum are
          the publisher's (on the Next server they would be the server's). */}
      {mode === 'scheduled' && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${hintId}-at`} className="text-sm font-medium">
            Data e hora de entrada em vigor
          </label>
          <input
            id={`${hintId}-at`}
            name="effectiveFrom"
            type="datetime-local"
            required
            min={localInputValue(new Date())}
            aria-describedby={hintId}
            className="w-64 rounded-md border border-input bg-background px-3 py-2"
          />
          <p id={hintId} className="text-sm text-muted-foreground">
            Hora de {Intl.DateTimeFormat().resolvedOptions().timeZone}. Todas as lojas mudam a essa
            hora (até 10 s depois).
          </p>
        </div>
      )}
      <button type="submit" disabled={pending} className={primary}>
        {mode === 'now' ? 'Publicar o menu' : 'Agendar a publicação'}
      </button>
    </form>
  );
}

/** Confirming the cancellation in a native <dialog> (traps focus and closes with Esc). */
function CancelDialog({
  orgId,
  version,
  onClose,
  onCancelled,
}: {
  orgId: string;
  version: MenuVersionSummary | null;
  onClose: () => void;
  onCancelled: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (version && dialog && !dialog.open) dialog.showModal();
  }, [version]);

  async function confirm() {
    if (!version) return;
    setError(null);
    try {
      await api.cancelVersion(orgId, version.id);
      dialogRef.current?.close();
      onCancelled();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="cancel-version-title"
      onClose={() => {
        setError(null);
        onClose();
      }}
      className="m-auto w-full max-w-md rounded-xl border bg-background p-0 text-foreground backdrop:bg-black/50"
    >
      {version && (
        <div className="flex flex-col gap-4 p-6">
          <h2 id="cancel-version-title" className="text-xl font-semibold">
            Cancelar o agendamento?
          </h2>
          <p>
            A versão agendada para {when(version.effectiveFrom)} não vai entrar em vigor. Para a
            mudar, cancele-a e publique outra.
          </p>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="rounded-md border px-4 py-2 hover:bg-accent"
            >
              Manter
            </button>
            <button
              type="button"
              onClick={() => void confirm()}
              className="rounded-md bg-danger px-4 py-2 font-medium text-primary-foreground hover:opacity-90"
            >
              Cancelar o agendamento
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
