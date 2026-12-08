'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Allergen, Product, ProductInput, ProductionMode } from '@comanda/contract';
import { api, ApiRequestError, errorMessage } from '@/lib/api';
import { ALLERGEN_LABEL, centsToInput, parseEuros } from '@/lib/format';
import { Field } from '@/components/form';
import type { CatalogData } from './catalog-editor';
import { PhotoField } from './photo-field';

const MODE_LABEL: Record<ProductionMode, string> = {
  made_to_order: 'Feito por pedido (vai para uma posição da cozinha)',
  ready_stock: 'De stock pronto (sem ticket: montagem e vista de volume)',
  no_kitchen: 'Sem cozinha (ex.: bebidas)',
};
const MODES: ProductionMode[] = ['made_to_order', 'ready_stock', 'no_kitchen'];
const ALLERGENS = Object.keys(ALLERGEN_LABEL).filter((a): a is Allergen => a in ALLERGEN_LABEL);

const input = 'rounded-md border border-input bg-background px-3 py-2';
const smallButton = 'rounded-md border px-3 py-1 text-sm hover:bg-accent';

/** The product as the PUT receives it (without prices or image, which have their own routes). */
export function toInput(product: Product, overrides: Partial<ProductInput> = {}): ProductInput {
  return {
    categoryId: product.categoryId,
    name: product.name,
    ...(product.description ? { description: product.description } : {}),
    sortOrder: product.sortOrder,
    allergens: product.allergens,
    productionMode: product.productionMode,
    ...(product.stationTypeId ? { stationTypeId: product.stationTypeId } : {}),
    optionGroups: product.optionGroups.map((g) => ({
      id: g.id,
      name: g.name,
      minSelect: g.minSelect,
      maxSelect: g.maxSelect,
      options: g.options.map((o) => ({ id: o.id, name: o.name })),
    })),
    ...overrides,
  };
}

/** An option group being edited. The `key` is React's only; the `id` is the server's. */
interface GroupDraft {
  key: string;
  id?: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: { key: string; id?: string; name: string }[];
}

const newKey = () => crypto.randomUUID();
const draftsOf = (product: Product | null): GroupDraft[] =>
  (product?.optionGroups ?? []).map((g) => ({
    key: g.id,
    id: g.id,
    name: g.name,
    minSelect: g.minSelect,
    maxSelect: g.maxSelect,
    options: g.options.map((o) => ({ key: o.id, id: o.id, name: o.name })),
  }));

/**
 * The product in a native <dialog> (traps focus, closes with Esc, returns focus to the
 * button): the data and the options; once created, also the image and the prices. Combo
 * meals ("Menu Clássico" with a side and a drink) are "choose 1" option groups.
 */
export function ProductDialog({
  orgId,
  data,
  initial,
  onSaved,
  onClose,
}: {
  orgId: string;
  data: CatalogData;
  initial: Product | null;
  onSaved: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const errorId = useId();
  // After creating, the dialog stays open with the created product (for the image and the prices).
  const [product, setProduct] = useState<Product | null>(initial);
  const [mode, setMode] = useState<ProductionMode>(initial?.productionMode ?? 'made_to_order');
  const [groups, setGroups] = useState<GroupDraft[]>(() => draftsOf(initial));
  const [problems, setProblems] = useState<{ field: string; message: string }[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const invalid = (field: string) => problems.some((p) => p.field === `body/${field}`);
  const describedBy = (field: string) => (invalid(field) ? errorId : undefined);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const description = String(form.get('description') ?? '').trim();
    const stationTypeId = String(form.get('stationTypeId') ?? '');
    const body: ProductInput = {
      categoryId: String(form.get('categoryId') ?? ''),
      name: String(form.get('name') ?? ''),
      ...(description ? { description } : {}),
      ...(product ? { sortOrder: product.sortOrder } : {}),
      allergens: ALLERGENS.filter((a) => form.getAll('allergens').includes(a)),
      productionMode: mode,
      // Made to order: required. Ready stock: optional (that station's volume view).
      ...(mode !== 'no_kitchen' && stationTypeId ? { stationTypeId } : {}),
      optionGroups: groups.map((g) => ({
        ...(g.id ? { id: g.id } : {}),
        name: g.name,
        minSelect: g.minSelect,
        maxSelect: g.maxSelect,
        options: g.options.map((o) => ({ ...(o.id ? { id: o.id } : {}), name: o.name })),
      })),
    };
    setPending(true);
    setProblems([]);
    setSaved(null);
    try {
      const result = product
        ? await api.updateProduct(orgId, product.id, body)
        : await api.createProduct(orgId, body);
      setProduct(result);
      setGroups(draftsOf(result));
      setSaved(product ? 'Produto guardado.' : 'Produto criado. Pode pôr a foto e os preços.');
      onSaved();
    } catch (e) {
      const details = e instanceof ApiRequestError ? (e.body?.details ?? []) : [];
      setProblems(
        details.length > 0
          ? details.map((d) => ({ field: d.field, message: d.message }))
          : [{ field: '', message: errorMessage(e) }],
      );
    } finally {
      setPending(false);
    }
  }

  const updateGroup = (key: string, patch: Partial<GroupDraft>) =>
    setGroups((all) => all.map((g) => (g.key === key ? { ...g, ...patch } : g)));

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl border bg-background p-0 text-foreground backdrop:bg-black/50"
    >
      <div className="flex flex-col gap-6 p-6">
        <header className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-2xl font-semibold">
            {product ? `Editar ${product.name}` : 'Novo produto'}
          </h2>
          <button type="button" onClick={() => dialogRef.current?.close()} className={smallButton}>
            Fechar
          </button>
        </header>

        <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
          <Field
            label="Nome"
            name="name"
            required
            maxLength={100}
            defaultValue={product?.name}
            aria-invalid={invalid('name')}
          />
          <div className="flex flex-col gap-1">
            <label htmlFor={`${titleId}-description`} className="text-sm font-medium">
              Descrição
            </label>
            <textarea
              id={`${titleId}-description`}
              name="description"
              maxLength={500}
              rows={2}
              defaultValue={product?.description}
              className={input}
            />
          </div>
          <div className="flex flex-wrap gap-4">
            <div className="flex flex-col gap-1">
              <label htmlFor={`${titleId}-category`} className="text-sm font-medium">
                Categoria
              </label>
              <select
                id={`${titleId}-category`}
                name="categoryId"
                defaultValue={product?.categoryId ?? data.categories[0]?.id}
                aria-invalid={invalid('categoryId')}
                aria-describedby={describedBy('categoryId')}
                className={input}
              >
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${titleId}-mode`} className="text-sm font-medium">
                Modo de produção
              </label>
              <select
                id={`${titleId}-mode`}
                value={mode}
                onChange={(e) => {
                  const next = MODES.find((m) => m === e.target.value);
                  if (next) setMode(next);
                }}
                className={input}
              >
                {MODES.map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABEL[m]}
                  </option>
                ))}
              </select>
            </div>
            {mode !== 'no_kitchen' && (
              <div className="flex flex-col gap-1">
                <label htmlFor={`${titleId}-station`} className="text-sm font-medium">
                  {mode === 'made_to_order' ? 'Posição da cozinha' : 'Posição que repõe o stock'}
                </label>
                <select
                  // A different key per mode: the default value changes with it.
                  key={mode}
                  id={`${titleId}-station`}
                  name="stationTypeId"
                  defaultValue={
                    product?.stationTypeId ?? (mode === 'made_to_order' ? data.stations[0]?.id : '')
                  }
                  aria-invalid={invalid('stationTypeId')}
                  aria-describedby={describedBy('stationTypeId')}
                  className={input}
                >
                  {mode === 'ready_stock' && <option value="">Nenhuma</option>}
                  {data.stations.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <fieldset className="rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">Alérgenos</legend>
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
              {ALLERGENS.map((a) => (
                <label key={a} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="allergens"
                    value={a}
                    defaultChecked={product?.allergens.includes(a)}
                  />
                  {ALLERGEN_LABEL[a]}
                </label>
              ))}
            </div>
          </fieldset>

          <section aria-labelledby={`${titleId}-groups`} className="flex flex-col gap-3">
            <h3 id={`${titleId}-groups`} className="font-medium">
              Opções
            </h3>
            <p className="text-sm text-muted-foreground">
              Ex.: &quot;Tamanho&quot; (mínimo 1, máximo 1) ou &quot;Extras&quot; (mínimo 0, máximo
              3). Um menu é um produto com grupos &quot;Acompanhamento&quot; e &quot;Bebida&quot;.
            </p>
            {groups.map((group, gi) => (
              <fieldset key={group.key} className="flex flex-col gap-2 rounded-md border p-3">
                <legend className="px-1 text-sm font-medium">Grupo {gi + 1}</legend>
                <div className="flex flex-wrap items-end gap-3">
                  <Field
                    label="Nome do grupo"
                    required
                    maxLength={100}
                    value={group.name}
                    onChange={(e) => updateGroup(group.key, { name: e.target.value })}
                    aria-invalid={invalid(`optionGroups/${gi}/name`)}
                  />
                  <Field
                    label="Mínimo"
                    type="number"
                    min={0}
                    max={30}
                    required
                    className="w-24"
                    value={group.minSelect}
                    onChange={(e) => updateGroup(group.key, { minSelect: e.target.valueAsNumber })}
                    aria-invalid={invalid(`optionGroups/${gi}/minSelect`)}
                    aria-describedby={describedBy(`optionGroups/${gi}/minSelect`)}
                  />
                  <Field
                    label="Máximo"
                    type="number"
                    min={1}
                    max={30}
                    required
                    className="w-24"
                    value={group.maxSelect}
                    onChange={(e) => updateGroup(group.key, { maxSelect: e.target.valueAsNumber })}
                    aria-invalid={invalid(`optionGroups/${gi}/maxSelect`)}
                    aria-describedby={describedBy(`optionGroups/${gi}/maxSelect`)}
                  />
                  <button
                    type="button"
                    className={`${smallButton} text-danger`}
                    onClick={() => setGroups((all) => all.filter((g) => g.key !== group.key))}
                  >
                    Remover grupo {gi + 1}
                  </button>
                </div>
                <ol className="flex flex-col gap-2">
                  {group.options.map((option, oi) => (
                    <li key={option.key} className="flex items-end gap-2">
                      <Field
                        label={`Opção ${oi + 1}`}
                        required
                        maxLength={100}
                        value={option.name}
                        onChange={(e) =>
                          updateGroup(group.key, {
                            options: group.options.map((o) =>
                              o.key === option.key ? { ...o, name: e.target.value } : o,
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        className={smallButton}
                        disabled={group.options.length === 1}
                        onClick={() =>
                          updateGroup(group.key, {
                            options: group.options.filter((o) => o.key !== option.key),
                          })
                        }
                      >
                        Remover opção {oi + 1}
                      </button>
                    </li>
                  ))}
                </ol>
                <button
                  type="button"
                  className={`${smallButton} self-start`}
                  onClick={() =>
                    updateGroup(group.key, {
                      options: [...group.options, { key: newKey(), name: '' }],
                    })
                  }
                >
                  Acrescentar opção ao grupo {gi + 1}
                </button>
              </fieldset>
            ))}
            <button
              type="button"
              className={`${smallButton} self-start`}
              onClick={() =>
                setGroups((all) => [
                  ...all,
                  {
                    key: newKey(),
                    name: '',
                    minSelect: 1,
                    maxSelect: 1,
                    options: [{ key: newKey(), name: '' }],
                  },
                ])
              }
            >
              Acrescentar grupo de opções
            </button>
          </section>

          <div id={errorId} role="alert" className="text-sm text-danger">
            {problems.length > 0 && (
              <ul className="list-disc pl-6">
                {problems.map((p) => (
                  <li key={`${p.field}-${p.message}`}>{p.message}</li>
                ))}
              </ul>
            )}
          </div>
          <div role="status" className="text-sm text-success">
            {saved}
          </div>
          <button
            type="submit"
            disabled={pending}
            className="self-start rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {product ? 'Guardar produto' : 'Criar produto'}
          </button>
        </form>

        {product && (
          <>
            <PhotoField
              orgId={orgId}
              product={product}
              onSaved={(p) => {
                setProduct(p);
                onSaved();
              }}
            />
            <PricesForm
              // The rows are the options: if they change (product saved), the grid restarts.
              key={product.optionGroups.flatMap((g) => g.options.map((o) => o.id)).join()}
              orgId={orgId}
              product={product}
              data={data}
              onSaved={(p) => {
                setProduct(p);
                onSaved();
              }}
            />
          </>
        )}
      </div>
    </dialog>
  );
}

/**
 * The price grid: the product and each option (rows) in each price list (columns), in euros.
 * The server stores cents; the conversion is exact (`parseEuros`, no floating point).
 * Empty = no price in that list (and publishing refuses, saying which one is missing).
 */
function PricesForm({
  orgId,
  product,
  data,
  onSaved,
}: {
  orgId: string;
  product: Product;
  data: CatalogData;
  onSaved: (product: Product) => void;
}) {
  const rows = [
    { id: product.id, label: product.name, prices: product.prices },
    ...product.optionGroups.flatMap((g) =>
      g.options.map((o) => ({ id: o.id, label: `${g.name}: ${o.name}`, prices: o.prices })),
    ),
  ];
  const initial = () =>
    Object.fromEntries(
      rows.flatMap((row) =>
        data.priceLists.map((list) => [
          `${row.id}|${list.id}`,
          centsToInput(row.prices.find((p) => p.priceListId === list.id)?.cents),
        ]),
      ),
    );
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const headingId = useId();

  function entries(rowId: string) {
    return data.priceLists.flatMap((list) => {
      const cents = parseEuros(values[`${rowId}|${list.id}`] ?? '');
      return typeof cents === 'number' ? [{ priceListId: list.id, cents }] : [];
    });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaved(null);
    const bad = Object.entries(values).filter(([, v]) => parseEuros(v) === null);
    if (bad.length > 0) {
      setError('Há preços inválidos: escreva, por exemplo, 6,50.');
      return;
    }
    try {
      const updated = await api.setPrices(orgId, product.id, {
        prices: entries(product.id),
        options: rows.slice(1).map((row) => ({ optionId: row.id, prices: entries(row.id) })),
      });
      setSaved('Preços guardados.');
      onSaved(updated);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (data.priceLists.length === 0) {
    return <p className="text-muted-foreground">Crie uma tabela de preços para pôr preços.</p>;
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h3 id={headingId} className="text-lg font-medium">
        Preços (€, IVA incluído)
      </h3>
      <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-3">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th scope="col" className="p-2 text-left">
                  Item
                </th>
                {data.priceLists.map((list) => (
                  <th key={list.id} scope="col" className="p-2 text-left">
                    {list.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t">
                  <th scope="row" className="p-2 text-left font-normal">
                    {row.label}
                  </th>
                  {data.priceLists.map((list) => {
                    const key = `${row.id}|${list.id}`;
                    return (
                      <td key={list.id} className="p-2">
                        <input
                          aria-label={`Preço de ${row.label} na tabela ${list.name}`}
                          inputMode="decimal"
                          value={values[key] ?? ''}
                          placeholder="0,00"
                          aria-invalid={parseEuros(values[key] ?? '') === null}
                          onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                          className="w-24 rounded-md border border-input bg-background px-2 py-1"
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p role="alert" className="min-h-5 text-sm text-danger">
          {error}
        </p>
        <p role="status" className="text-sm text-success">
          {saved}
        </p>
        <button
          type="submit"
          className="self-start rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90"
        >
          Guardar preços
        </button>
      </form>
    </section>
  );
}
