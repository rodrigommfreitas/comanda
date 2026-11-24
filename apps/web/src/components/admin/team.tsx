'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { InviteCreated, Member, OrgRole, StoreRole } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';

const ROLE_LABEL: Record<OrgRole | StoreRole, string> = {
  org_owner: 'Dono',
  menu_manager: 'Gestor de menu',
  analyst: 'Analista',
  store_manager: 'Gerente',
  cashier: 'Caixa',
  kitchen: 'Cozinha',
};
const ORG_ROLES: OrgRole[] = ['org_owner', 'menu_manager', 'analyst'];
const STORE_ROLES: StoreRole[] = ['store_manager', 'cashier', 'kitchen'];
/** O que um gerente de loja pode dar e tirar (o servidor volta a verificar: 403). */
const BELOW_MANAGER: StoreRole[] = ['cashier', 'kitchen'];

type Scope = { kind: 'org'; id: string } | { kind: 'store'; id: string };

/**
 * A equipa de uma organização ou de uma loja: os membros, convidar (a ligação aparece
 * uma vez, para copiar e enviar) e remover (com confirmação num <dialog> nativo).
 * `limited`: quem vê é um gerente de loja, que só gere caixa e cozinha.
 */
export function Team({ scope, limited }: { scope: Scope; limited: boolean }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [removing, setRemoving] = useState<Member | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = scope.kind === 'org' ? api.orgMembers(scope.id) : api.storeMembers(scope.id);
    load.then(
      (list) => !cancelled && setMembers(list.items),
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [scope.kind, scope.id, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const roles: (OrgRole | StoreRole)[] =
    scope.kind === 'org' ? ORG_ROLES : limited ? BELOW_MANAGER : STORE_ROLES;
  const canRemove = (m: Member) =>
    scope.kind === 'org' || !limited || BELOW_MANAGER.some((r) => r === m.role);

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="members-title" className="flex flex-col gap-3">
        <h2 id="members-title" className="text-xl font-semibold">
          Membros
        </h2>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        {!members && !error && <p role="status">A carregar…</p>}
        {members && (
          <ul aria-label="Membros" className="flex flex-col gap-2">
            {members.map((m) => (
              <li
                key={m.userId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3"
              >
                <span>
                  <strong>{m.name}</strong>{' '}
                  <span className="text-sm text-muted-foreground">
                    {m.email} · {ROLE_LABEL[m.role]}
                  </span>
                </span>
                {canRemove(m) && (
                  <button
                    type="button"
                    onClick={() => setRemoving(m)}
                    className="rounded-md border px-3 py-1 text-sm text-danger hover:bg-accent"
                  >
                    Remover {m.name}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <InviteForm scope={scope} roles={roles} />

      <RemoveDialog
        scope={scope}
        member={removing}
        onClose={() => setRemoving(null)}
        onRemoved={reload}
      />
    </div>
  );
}

function InviteForm({ scope, roles }: { scope: Scope; roles: (OrgRole | StoreRole)[] }) {
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<InviteCreated | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get('email') ?? '');
    const role = String(data.get('role') ?? '');
    setPending(true);
    setError(null);
    setCopied(false);
    try {
      const orgRole = ORG_ROLES.find((r) => r === role);
      const storeRole = STORE_ROLES.find((r) => r === role);
      const invite =
        scope.kind === 'org' && orgRole
          ? await api.inviteToOrg(scope.id, { email, role: orgRole })
          : scope.kind === 'store' && storeRole
            ? await api.inviteToStore(scope.id, { email, role: storeRole })
            : null;
      if (!invite) throw new Error('Papel inválido');
      setCreated(invite);
      form.reset();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  const link = created ? `${window.location.origin}${created.path}` : '';

  return (
    <section aria-labelledby="invite-title" className="flex flex-col gap-3">
      <h2 id="invite-title" className="text-xl font-semibold">
        Convidar
      </h2>
      <form onSubmit={onSubmit} className="flex flex-col gap-3 rounded-lg border p-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="invite-email" className="text-sm font-medium">
            Email da pessoa
          </label>
          <input
            id="invite-email"
            name="email"
            type="email"
            required
            autoComplete="off"
            aria-describedby="invite-email-hint"
            className="rounded-md border border-input bg-background px-3 py-2"
          />
          <p id="invite-email-hint" className="text-sm text-muted-foreground">
            Só a conta com este email poderá aceitar.
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="invite-role" className="text-sm font-medium">
            Papel
          </label>
          <select
            id="invite-role"
            name="role"
            className="w-60 rounded-md border border-input bg-background px-3 py-2"
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </div>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={pending}
          className="self-start rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          Criar convite
        </button>
      </form>

      {created && (
        <div role="status" className="flex flex-col gap-2 rounded-lg border border-success p-4">
          <p>
            Convite para <strong>{created.email}</strong> ({ROLE_LABEL[created.role]}). Envie esta
            ligação: só aparece agora, e vale 72 horas.
          </p>
          <label htmlFor="invite-link" className="text-sm font-medium">
            Ligação do convite
          </label>
          <div className="flex gap-2">
            <input
              id="invite-link"
              readOnly
              value={link}
              className="flex-1 rounded-md border border-input bg-muted px-3 py-2 font-mono text-sm"
            />
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(link).then(() => setCopied(true));
              }}
              className="rounded-md border px-3 py-2 hover:bg-accent"
            >
              {copied ? 'Copiada' : 'Copiar'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function RemoveDialog({
  scope,
  member,
  onClose,
  onRemoved,
}: {
  scope: Scope;
  member: Member | null;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (member && dialog && !dialog.open) dialog.showModal();
  }, [member]);

  async function remove() {
    if (!member) return;
    setError(null);
    try {
      if (scope.kind === 'org') await api.removeOrgMember(scope.id, member.userId);
      else await api.removeStoreMember(scope.id, member.userId);
      dialogRef.current?.close();
      onRemoved();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="remove-title"
      onClose={() => {
        setError(null);
        onClose();
      }}
      className="m-auto w-full max-w-md rounded-xl border bg-background p-0 text-foreground backdrop:bg-black/50"
    >
      {member && (
        <div className="flex flex-col gap-4 p-6">
          <h2 id="remove-title" className="text-xl font-semibold">
            Remover {member.name}?
          </h2>
          <p>
            Deixa de ter acesso já, e os ecrãs que tenha abertos
            {scope.kind === 'org' ? ' nesta organização' : ' nesta loja'} desligam-se.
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
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void remove()}
              className="rounded-md bg-danger px-4 py-2 font-medium text-primary-foreground hover:opacity-90"
            >
              Remover
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
