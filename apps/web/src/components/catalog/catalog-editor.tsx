'use client';

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type {
  Category,
  MenuVersionSummary,
  Organization,
  PriceList,
  Product,
  StationType,
  Store,
} from '@comanda/contract';
import { api, ApiRequestError, errorMessage } from '@/lib/api';
import { Field, FormError, SubmitButton } from '@/components/form';
import { ProductsSection } from './products-section';
import { VersionsSection } from './versions-section';
import { reorder } from './reorder';

/** Everything the editor shows, read at once (and reread after each change). */
export interface CatalogData {
  organization: Organization;
  categories: Category[];
  stations: StationType[];
  priceLists: PriceList[];
  products: Product[];
  stores: Store[];
  versions: MenuVersionSummary[];
}

const button = 'rounded-md border px-3 py-1 text-sm hover:bg-accent disabled:opacity-50';

/**
 * An organization's catalog (draft) editor: categories, stations, price lists and
 * stores, products (with options, prices and an image) and publishing. Each section is a
 * native <details>. The server decides what can be done: the page only shows the error
 * (403, 409, 422) it returns.
 */
export function CatalogEditor({ orgId }: { orgId: string }) {
  const [data, setData] = useState<CatalogData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    // Independent reads: in parallel (outside any transaction, in the browser).
    Promise.all([
      api.organization(orgId),
      api.categories(orgId),
      api.stationTypes(orgId),
      api.priceLists(orgId),
      api.products(orgId),
      api.listStores(orgId),
      api.menuVersions(orgId),
    ]).then(
      ([organization, categories, stations, priceLists, products, stores, versions]) => {
        if (cancelled) return;
        setData({
          organization,
          categories: [...categories.items].sort((a, b) => a.sortOrder - b.sortOrder),
          stations: stations.items,
          priceLists: priceLists.items,
          products: products.items,
          stores: stores.items,
          versions: versions.items,
        });
      },
      (e: unknown) => {
        if (cancelled) return;
        setError(
          e instanceof ApiRequestError && e.status === 403
            ? 'Só o dono e o gestor de menu editam o catálogo.'
            : errorMessage(e),
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [orgId, version]);

  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">A carregar o catálogo…</p>;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground">
        Está a editar o <strong>rascunho</strong> de {data.organization.name}. As lojas só veem as
        mudanças depois de publicar.
      </p>
      <Section title="Categorias" open>
        <CategoriesSection orgId={orgId} categories={data.categories} onChange={reload} />
      </Section>
      <Section title="Posições da cozinha">
        <StationsSection orgId={orgId} stations={data.stations} onChange={reload} />
      </Section>
      <Section title="Tabelas de preços e lojas">
        <PriceListsSection
          orgId={orgId}
          priceLists={data.priceLists}
          stores={data.stores}
          onChange={reload}
        />
      </Section>
      <Section title={`Produtos (${data.products.length})`} open>
        <ProductsSection orgId={orgId} data={data} onChange={reload} />
      </Section>
      <Section title="Publicar e versões" open>
        <VersionsSection
          orgId={orgId}
          versions={data.versions}
          stores={data.stores}
          currency={data.organization.currency}
          onChange={reload}
        />
      </Section>
    </div>
  );
}

function Section({
  title,
  open,
  children,
}: {
  title: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={open} className="rounded-lg border bg-card p-4">
      <summary className="cursor-pointer text-xl font-semibold">{title}</summary>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </details>
  );
}

/**
 * A row with the name in a field and "Guardar" (one <form> per row: Enter saves). The
 * extra buttons (up, down, delete) come in `children`.
 */
function RenameRow({
  label,
  name,
  onRename,
  children,
}: {
  label: string;
  name: string;
  onRename: (name: string) => Promise<void>;
  children?: ReactNode;
}) {
  // Callers pass `key={name}`: if the name changes on the server, the field restarts with it.
  const [value, setValue] = useState(name);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void onRename(value);
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <input
        aria-label={label}
        value={value}
        required
        maxLength={100}
        onChange={(e) => setValue(e.target.value)}
        className="min-w-48 flex-1 rounded-md border border-input bg-background px-3 py-1.5"
      />
      <button type="submit" className={button} disabled={value.trim() === name}>
        Guardar<span className="sr-only"> {label}</span>
      </button>
      {children}
    </form>
  );
}

/** A one-row form to create (category, station, price list). */
function CreateForm({
  label,
  action,
  onCreate,
}: {
  label: string;
  action: string;
  onCreate: (name: string) => Promise<void>;
}) {
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    await onCreate(String(new FormData(form).get('name') ?? ''));
    form.reset();
  }
  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-wrap items-end gap-2">
      <Field label={label} name="name" required maxLength={100} className="min-w-60" />
      <SubmitButton>{action}</SubmitButton>
    </form>
  );
}

/** Runs an action; if it fails, shows the server error. If it succeeds, rereads everything. */
function useAction(onChange: () => void) {
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setError(null);
      try {
        await action();
        onChange();
      } catch (e) {
        setError(errorMessage(e));
      }
    },
    [onChange],
  );
  return { error, run };
}

// ------------------------------------------------------------------ categorias

function CategoriesSection({
  orgId,
  categories,
  onChange,
}: {
  orgId: string;
  categories: Category[];
  onChange: () => void;
}) {
  const { error, run } = useAction(onChange);

  /** Swaps with the neighbour and saves only those whose position changed (one at a time). */
  const move = (index: number, delta: -1 | 1) =>
    run(async () => {
      for (const { item, sortOrder } of reorder(categories, index, delta)) {
        await api.updateCategory(orgId, item.id, { sortOrder });
      }
    });

  return (
    <>
      {categories.length === 0 && <p className="text-muted-foreground">Ainda não há categorias.</p>}
      <ol aria-label="Categorias" className="flex flex-col gap-2">
        {categories.map((category, i) => (
          <li key={category.id}>
            <RenameRow
              key={category.name}
              label={`Nome da categoria ${category.name}`}
              name={category.name}
              onRename={(name) => run(() => api.updateCategory(orgId, category.id, { name }))}
            >
              <MoveButtons
                name={category.name}
                first={i === 0}
                last={i === categories.length - 1}
                onMove={(delta) => void move(i, delta)}
              />
              <button
                type="button"
                className={`${button} text-danger`}
                onClick={() => void run(() => api.deleteCategory(orgId, category.id))}
              >
                Apagar<span className="sr-only"> categoria {category.name}</span>
              </button>
            </RenameRow>
          </li>
        ))}
      </ol>
      <FormError message={error} />
      <CreateForm
        label="Nova categoria"
        action="Criar categoria"
        onCreate={(name) => run(() => api.createCategory(orgId, { name }))}
      />
    </>
  );
}

/**
 * Up and down: native buttons (Tab and Enter reach everything, rule 13). Dragging would be
 * an extra path, never the only one.
 */
export function MoveButtons({
  name,
  first,
  last,
  onMove,
}: {
  name: string;
  first: boolean;
  last: boolean;
  onMove: (delta: -1 | 1) => void;
}) {
  return (
    <>
      <button type="button" className={button} disabled={first} onClick={() => onMove(-1)}>
        Subir<span className="sr-only"> {name}</span>
      </button>
      <button type="button" className={button} disabled={last} onClick={() => onMove(1)}>
        Descer<span className="sr-only"> {name}</span>
      </button>
    </>
  );
}

// ------------------------------------------------------------------ stations

function StationsSection({
  orgId,
  stations,
  onChange,
}: {
  orgId: string;
  stations: StationType[];
  onChange: () => void;
}) {
  const { error, run } = useAction(onChange);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Cada produto feito por pedido vai para uma posição (grelhador, fritos…). Os ecrãs da cozinha
        mostram uma posição cada.
      </p>
      <ul aria-label="Posições" className="flex flex-col gap-2">
        {stations.map((station) => (
          <li key={station.id}>
            <RenameRow
              key={station.name}
              label={`Nome da posição ${station.name}`}
              name={station.name}
              onRename={(name) => run(() => api.renameStationType(orgId, station.id, name))}
            >
              <button
                type="button"
                className={`${button} text-danger`}
                onClick={() => void run(() => api.deleteStationType(orgId, station.id))}
              >
                Apagar<span className="sr-only"> posição {station.name}</span>
              </button>
            </RenameRow>
          </li>
        ))}
      </ul>
      <FormError message={error} />
      <CreateForm
        label="Nova posição"
        action="Criar posição"
        onCreate={(name) => run(() => api.createStationType(orgId, name))}
      />
    </>
  );
}

// ------------------------------------------------------------------ tabelas e lojas

function PriceListsSection({
  orgId,
  priceLists,
  stores,
  onChange,
}: {
  orgId: string;
  priceLists: PriceList[];
  stores: Store[];
  onChange: () => void;
}) {
  const { error, run } = useAction(onChange);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Uma tabela é um conjunto de preços (ex.: &quot;Lisboa&quot;, &quot;Aeroporto&quot;). Cada
        loja usa uma.
      </p>
      <ul aria-label="Tabelas de preços" className="flex flex-col gap-2">
        {priceLists.map((list) => (
          <li key={list.id}>
            <RenameRow
              key={list.name}
              label={`Nome da tabela ${list.name}`}
              name={list.name}
              onRename={(name) => run(() => api.renamePriceList(orgId, list.id, name))}
            />
          </li>
        ))}
      </ul>
      <CreateForm
        label="Nova tabela de preços"
        action="Criar tabela"
        onCreate={(name) => run(() => api.createPriceList(orgId, name))}
      />

      <h3 className="font-medium">Tabela de cada loja</h3>
      {stores.length === 0 && <p className="text-muted-foreground">Sem lojas.</p>}
      <ul className="flex flex-col gap-2">
        {stores.map((store) => {
          const id = `price-list-${store.id}`;
          return (
            <li key={store.id} className="flex flex-wrap items-center gap-3">
              <label htmlFor={id} className="min-w-40">
                {store.name}
              </label>
              <select
                id={id}
                value={store.priceListId ?? ''}
                onChange={(e) => void run(() => api.assignPriceList(store.id, e.target.value))}
                className="rounded-md border border-input bg-background px-3 py-1.5"
              >
                {!store.priceListId && (
                  <option value="" disabled>
                    Sem tabela (a loja não tem menu)
                  </option>
                )}
                {priceLists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
      <FormError message={error} />
    </>
  );
}
