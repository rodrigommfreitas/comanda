'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AuditAction, AuditEntry, AuditPage } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';

const ACTION_LABEL: Record<AuditAction, string> = {
  'price.update': 'Mudou preços',
  'store.price_list': 'Mudou a tabela de preços da loja',
  'menu.publish': 'Publicou uma versão do menu',
  'menu.cancel': 'Cancelou uma versão agendada do menu',
  'menu.restore': 'Repôs uma versão anterior do menu',
  'menu.activate': 'Uma versão agendada do menu entrou em vigor',
  'product.image': 'Mudou a foto de um produto',
  'product.enabled': 'Mudou os produtos servidos na loja',
  'org.settings': 'Mudou as definições da organização',
  'device.approve': 'Emparelhou um ecrã',
  'device.revoke': 'Revogou um ecrã',
  'payment.counter': 'Registou um pagamento na caixa',
  'order.cancel': 'Anulou um pedido',
  'order.refund': 'Reembolsou um pedido',
  'member.invite': 'Convidou alguém para a equipa',
  'member.join': 'Entrou na equipa (aceitou um convite)',
  'member.remove': 'Removeu alguém da equipa',
};

const time = (iso: string) =>
  new Intl.DateTimeFormat('pt-PT', { dateStyle: 'short', timeStyle: 'medium' }).format(
    new Date(iso),
  );

/**
 * O registo de auditoria de uma loja ou de uma organização, do mais recente para o mais
 * antigo, paginado por cursor. O antes e o depois ficam num <details> (são JSON livre).
 */
export function AuditLog({ scope, id }: { scope: 'store' | 'org'; id: string }) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const fetchPage = useCallback(
    (cursor?: string): Promise<AuditPage> =>
      scope === 'store' ? api.storeAudit(id, cursor) : api.orgAudit(id, cursor),
    [scope, id],
  );

  useEffect(() => {
    let cancelled = false;
    fetchPage().then(
      (page) => {
        if (cancelled) return;
        setEntries(page.items);
        setNextCursor(page.nextCursor);
        setLoaded(true);
      },
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [fetchPage]);

  async function more() {
    if (!nextCursor) return;
    try {
      const page = await fetchPage(nextCursor);
      setEntries((current) => [...current, ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (error) return <p role="alert">{error}</p>;
  if (!loaded) return <p role="status">A carregar…</p>;
  if (entries.length === 0) return <p className="text-muted-foreground">Ainda sem registos.</p>;

  return (
    <div className="flex flex-col gap-4">
      <ol aria-label="Registos de auditoria" className="flex flex-col gap-3">
        {entries.map((entry) => (
          <li key={entry.id} className="rounded-lg border bg-card p-3">
            <p>
              <time dateTime={entry.at} className="text-sm text-muted-foreground">
                {time(entry.at)}
              </time>{' '}
              · <strong>{entry.actor.name}</strong> · {ACTION_LABEL[entry.action]}
              {entry.target.label && <> · {entry.target.label}</>}
            </p>
            {entry.reason && <p className="text-sm">Motivo: {entry.reason}</p>}
            {(entry.before !== undefined || entry.after !== undefined) && (
              <details className="mt-1 text-sm">
                <summary className="cursor-pointer">Antes e depois</summary>
                <pre className="mt-1 overflow-x-auto rounded bg-muted p-2 text-xs">
                  {JSON.stringify({ antes: entry.before, depois: entry.after }, null, 2)}
                </pre>
              </details>
            )}
          </li>
        ))}
      </ol>
      {nextCursor && (
        <button
          type="button"
          onClick={() => void more()}
          className="self-start rounded-md border px-4 py-2 hover:bg-accent"
        >
          Mostrar mais
        </button>
      )}
    </div>
  );
}
