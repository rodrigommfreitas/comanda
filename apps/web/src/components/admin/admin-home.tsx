'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Me, OrgMembership, Store } from '@comanda/contract';
import { api, ApiRequestError, errorMessage } from '@/lib/api';
import { OrgPolicy } from '@/components/admin/org-policy';
import { StoreProducts } from '@/components/admin/store-products';
import { StoreDevices } from '@/components/devices/store-devices';
import { Field, FormError, SubmitButton } from '@/components/form';

type State =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const ROLE_LABEL: Record<string, string> = {
  org_owner: 'Dono',
  menu_manager: 'Gestor de menu',
  analyst: 'Analista',
  store_manager: 'Gerente',
  cashier: 'Caixa',
  kitchen: 'Cozinha',
};

/**
 * Provisional backoffice: who I am, my organizations and stores, and creating both.
 * Hiding a form here is only a convenience: the server decides (403).
 */
export function AdminHome() {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'loading' });
  // Changing the version reloads `me` (after creating an organization).
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    api.me().then(
      (me) => !cancelled && setState({ kind: 'ready', me }),
      (e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiRequestError && e.status === 401) setState({ kind: 'anonymous' });
        else setState({ kind: 'error', message: errorMessage(e) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [version]);

  async function logout() {
    await api.logout();
    router.push('/login');
  }

  if (state.kind === 'loading') return <p role="status">A carregar…</p>;
  if (state.kind === 'error') return <p role="alert">{state.message}</p>;
  if (state.kind === 'anonymous') {
    return (
      <p>
        Precisa de{' '}
        <Link href="/login" className="text-primary underline">
          entrar
        </Link>{' '}
        para usar o backoffice.
      </p>
    );
  }

  const { me } = state;
  const ownOrgIds = new Set(me.organizations.map((o) => o.id));
  const otherStores = me.stores.filter((s) => !ownOrgIds.has(s.organizationId));

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <p>
          Sessão de <strong>{me.user.name}</strong> ({me.user.email})
        </p>
        <Link href="/account" className="text-sm text-primary underline">
          Os meus pedidos
        </Link>
        <Link href="/account/sessions" className="text-sm text-primary underline">
          As minhas sessões
        </Link>
        <button
          type="button"
          onClick={logout}
          className="rounded-md border px-3 py-1.5 text-sm hover:bg-accent"
        >
          Sair
        </button>
      </header>

      <section aria-labelledby="orgs-title" className="flex flex-col gap-4">
        <h2 id="orgs-title" className="text-xl font-semibold">
          Organizações
        </h2>
        {me.organizations.length === 0 && (
          <p className="text-muted-foreground">Ainda não pertence a nenhuma organização.</p>
        )}
        <ul className="flex flex-col gap-4">
          {me.organizations.map((org) => (
            <li key={org.id}>
              <OrganizationCard org={org} />
            </li>
          ))}
        </ul>
        <CreateOrganizationForm onCreated={reload} />
      </section>

      {otherStores.length > 0 && (
        <section aria-labelledby="stores-title" className="flex flex-col gap-2">
          <h2 id="stores-title" className="text-xl font-semibold">
            Lojas onde trabalho
          </h2>
          <ul className="list-disc pl-6">
            {otherStores.map((s) => (
              <li key={s.id}>
                {s.name} <span className="text-muted-foreground">({ROLE_LABEL[s.role]})</span>
                <StoreLinks
                  storeId={s.id}
                  storeName={s.name}
                  canAudit={s.role === 'store_manager'}
                />
                {s.role === 'store_manager' && (
                  <>
                    <ProductsDetails storeId={s.id} storeName={s.name} />
                    <DevicesDetails storeId={s.id} storeName={s.name} />
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function OrganizationCard({ org }: { org: OrgMembership }) {
  const [stores, setStores] = useState<Store[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    api.listStores(org.id).then(
      (list) => !cancelled && setStores(list.items),
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [org.id, version]);

  const headingId = `org-${org.id}`;
  return (
    <article
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <h3 id={headingId} className="text-lg font-medium">
        {org.name}{' '}
        <span className="text-sm font-normal text-muted-foreground">
          /{org.slug} · {ROLE_LABEL[org.role]}
        </span>
      </h3>
      {error && <p role="alert">{error}</p>}
      {stores && stores.length === 0 && <p className="text-muted-foreground">Sem lojas.</p>}
      {stores && stores.length > 0 && (
        <ul aria-label={`Lojas de ${org.name}`} className="list-disc pl-6">
          {stores.map((s) => (
            <li key={s.id}>
              {s.name}{' '}
              <span className="text-sm text-muted-foreground">
                /{org.slug}/{s.slug} · {s.timezone} · números {s.orderPrefix}-001
              </span>
              {org.role === 'org_owner' && (
                <>
                  <StoreLinks storeId={s.id} storeName={s.name} canAudit />
                  <ProductsDetails storeId={s.id} storeName={s.name} />
                  <DevicesDetails storeId={s.id} storeName={s.name} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {(org.role === 'org_owner' || org.role === 'analyst') && (
        <Link href={`/admin/reports?org=${org.id}`} className="text-sm text-primary underline">
          Relatórios de {org.name}
        </Link>
      )}
      {(org.role === 'org_owner' || org.role === 'menu_manager') && (
        <Link href={`/admin/catalog?org=${org.id}`} className="text-sm text-primary underline">
          Catálogo de {org.name}
        </Link>
      )}
      {org.role === 'org_owner' && (
        <span className="flex gap-3 text-sm">
          <Link href={`/admin/team?org=${org.id}`} className="text-primary underline">
            Equipa de {org.name}
          </Link>
          <Link href={`/admin/audit?org=${org.id}`} className="text-primary underline">
            Auditoria de {org.name}
          </Link>
        </span>
      )}
      {org.role === 'org_owner' && <OrgPolicy orgId={org.id} orgName={org.name} />}
      {org.role === 'org_owner' && <CreateStoreForm orgId={org.id} onCreated={reload} />}
    </article>
  );
}

function CreateOrganizationForm({ onCreated }: { onCreated: () => void }) {
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError(null);
    try {
      await api.createOrganization({
        name: String(data.get('name')),
        slug: String(data.get('slug')),
      });
      form.reset();
      onCreated();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <details className="rounded-lg border p-4">
      <summary className="cursor-pointer font-medium">Criar organização</summary>
      <form onSubmit={onSubmit} className="mt-4 flex flex-col gap-3">
        <Field label="Nome" name="name" required maxLength={100} />
        <Field
          label="Endereço"
          name="slug"
          required
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          hint="Minúsculas, números e hífenes (ex.: burgers-lisboa)."
        />
        <FormError message={error} />
        <SubmitButton>Criar organização</SubmitButton>
      </form>
    </details>
  );
}

function CreateStoreForm({ orgId, onCreated }: { orgId: string; onCreated: () => void }) {
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError(null);
    try {
      await api.createStore(orgId, {
        name: String(data.get('name')),
        slug: String(data.get('slug')),
      });
      form.reset();
      onCreated();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">Criar loja</summary>
      <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-3">
        <Field label="Nome da loja" name="name" required maxLength={100} />
        <Field label="Endereço da loja" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
        <FormError message={error} />
        <SubmitButton>Criar loja</SubmitButton>
      </form>
    </details>
  );
}

/** The products the store serves, in a native <details> (only opened when needed). */
function ProductsDetails({ storeId, storeName }: { storeId: string; storeName: string }) {
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-sm font-medium">Produtos de {storeName}</summary>
      <div className="mt-2">
        <StoreProducts storeId={storeId} storeName={storeName} />
      </div>
    </details>
  );
}

/** A store's devices, closed in a native <details> so they do not fill the page. */
function DevicesDetails({ storeId, storeName }: { storeId: string; storeName: string }) {
  return (
    <details className="mt-1 mb-2">
      <summary className="cursor-pointer text-sm font-medium">Dispositivos de {storeName}</summary>
      <div className="mt-2">
        <StoreDevices storeId={storeId} />
      </div>
    </details>
  );
}

/**
 * The store pages this role has access to. Hiding a link is only a convenience: the
 * route answers 403 anyway.
 */
function StoreLinks({
  storeId,
  storeName,
  canAudit,
}: {
  storeId: string;
  storeName: string;
  canAudit: boolean;
}) {
  return (
    <span className="ml-2 inline-flex flex-wrap gap-x-3 text-sm">
      <Link href={`/admin/orders?store=${storeId}`} className="text-primary underline">
        Pedidos de {storeName}
      </Link>
      {canAudit && (
        <>
          <Link href={`/admin/team?store=${storeId}`} className="text-primary underline">
            Equipa de {storeName}
          </Link>
          <Link href={`/admin/reports?store=${storeId}`} className="text-primary underline">
            Relatórios de {storeName}
          </Link>
          <Link href={`/admin/audit?store=${storeId}`} className="text-primary underline">
            Auditoria de {storeName}
          </Link>
        </>
      )}
    </span>
  );
}
