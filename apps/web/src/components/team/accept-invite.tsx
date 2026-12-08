'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { InviteSummary, Me } from '@comanda/contract';
import { api, ApiRequestError, errorMessage } from '@/lib/api';

const ROLE_LABEL: Record<InviteSummary['role'], string> = {
  org_owner: 'dono',
  menu_manager: 'gestor de menu',
  analyst: 'analista',
  store_manager: 'gerente',
  cashier: 'caixa',
  kitchen: 'cozinha',
};

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; invite: InviteSummary; me: Me | null };

/**
 * An invite page. Without a session: log in or sign up, and come back here (`?next=`).
 * With a session: accept. Only the account with the invited email can (the server says 403).
 */
export function AcceptInvite({ token }: { token: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.invite(token),
      api.me().catch((e: unknown) => {
        if (e instanceof ApiRequestError && e.status === 401) return null;
        throw e;
      }),
    ]).then(
      ([invite, me]) => !cancelled && setState({ kind: 'ready', invite, me }),
      (e: unknown) => !cancelled && setState({ kind: 'error', message: errorMessage(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function accept() {
    setPending(true);
    setError(null);
    try {
      await api.acceptInvite(token);
      router.push('/admin');
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  }

  if (state.kind === 'loading') return <p role="status">A carregar o convite…</p>;
  if (state.kind === 'error') return <p role="alert">{state.message}</p>;

  const { invite, me } = state;
  const next = encodeURIComponent(`/invite/${token}`);
  const place = invite.storeName
    ? `${invite.storeName} (${invite.organizationName})`
    : invite.organizationName;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-lg">
        Foi convidado para <strong>{place}</strong>, como <strong>{ROLE_LABEL[invite.role]}</strong>
        .
      </p>
      {me ? (
        <>
          <p className="text-sm text-muted-foreground">Vai aceitar com a conta {me.user.email}.</p>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <button
            type="button"
            disabled={pending}
            onClick={() => void accept()}
            className="self-start rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            Aceitar o convite
          </button>
        </>
      ) : (
        <p>
          Para aceitar,{' '}
          <Link href={`/login?next=${next}`} className="text-primary underline">
            entre
          </Link>{' '}
          ou{' '}
          <Link href={`/register?next=${next}`} className="text-primary underline">
            crie uma conta
          </Link>{' '}
          com o email convidado.
        </p>
      )}
    </div>
  );
}
