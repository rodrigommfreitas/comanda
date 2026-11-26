import type { Allergen, FieldChange, MenuDiff } from '@comanda/contract';
import { ALLERGEN_LABEL, formatMoney } from '@/lib/format';

const FIELD_LABEL: Record<FieldChange['field'], string> = {
  name: 'Nome',
  description: 'Descrição',
  category: 'Categoria',
  allergens: 'Alérgenos',
  productionMode: 'Modo de produção',
  station: 'Posição',
  image: 'Foto',
  options: 'Opções',
};

const MODE_LABEL: Record<string, string> = {
  made_to_order: 'Feito por pedido',
  ready_stock: 'De stock pronto',
  no_kitchen: 'Sem cozinha',
};

const isAllergen = (code: string): code is Allergen => code in ALLERGEN_LABEL;

/** O valor de um campo em texto para pessoas (os alérgenos e os modos vêm como códigos). */
function show(field: FieldChange['field'], value: string | undefined): string {
  if (value === undefined || value === '') return '—';
  if (field === 'image') return 'foto';
  if (field === 'productionMode') return MODE_LABEL[value] ?? value;
  if (field === 'allergens') {
    return value
      .split(', ')
      .map((a) => (isAllergen(a) ? ALLERGEN_LABEL[a] : a))
      .join(', ');
  }
  return value;
}

/**
 * O que muda entre duas versões, em listas (e uma tabela para os preços). Só leitura:
 * nenhum elemento interativo.
 */
export function DiffView({ diff, currency }: { diff: MenuDiff; currency: string }) {
  const money = (cents: number | undefined) =>
    cents === undefined ? 'sem preço' : formatMoney(cents, currency);
  if (diff.empty) return <p>Nada muda: as duas versões são iguais.</p>;
  const { products, categories } = diff;
  return (
    <div className="flex flex-col gap-3 text-sm">
      {(categories.added.length > 0 ||
        categories.removed.length > 0 ||
        categories.renamed.length > 0) && (
        <div>
          <h4 className="font-medium">Categorias</h4>
          <ul className="list-disc pl-6">
            {categories.added.map((c) => (
              <li key={`+${c}`}>Nova: {c}</li>
            ))}
            {categories.removed.map((c) => (
              <li key={`-${c}`}>Retirada: {c}</li>
            ))}
            {categories.renamed.map((c) => (
              <li key={`${c.from}>${c.to}`}>
                {c.from} → {c.to}
              </li>
            ))}
          </ul>
        </div>
      )}
      {products.added.length > 0 && (
        <div>
          <h4 className="font-medium">Produtos novos</h4>
          <ul className="list-disc pl-6">
            {products.added.map((p) => (
              <li key={p.id}>{p.name}</li>
            ))}
          </ul>
        </div>
      )}
      {products.removed.length > 0 && (
        <div>
          <h4 className="font-medium">Produtos retirados</h4>
          <ul className="list-disc pl-6">
            {products.removed.map((p) => (
              <li key={p.id}>{p.name}</li>
            ))}
          </ul>
        </div>
      )}
      {products.changed.map((p) => (
        <div key={p.id}>
          <h4 className="font-medium">{p.name}</h4>
          {p.fields.length > 0 && (
            <ul className="list-disc pl-6">
              {p.fields.map((f) => (
                <li key={f.field}>
                  {FIELD_LABEL[f.field]}:{' '}
                  {f.field === 'image'
                    ? f.before === undefined
                      ? 'passa a ter foto'
                      : f.after === undefined
                        ? 'deixa de ter foto'
                        : 'foto nova'
                    : `${show(f.field, f.before)} → ${show(f.field, f.after)}`}
                </li>
              ))}
            </ul>
          )}
          {p.prices.length > 0 && (
            <table className="mt-1 border-collapse">
              <caption className="sr-only">Preços de {p.name} que mudam</caption>
              <thead>
                <tr>
                  <th scope="col" className="pr-4 text-left">
                    Item
                  </th>
                  <th scope="col" className="pr-4 text-left">
                    Tabela
                  </th>
                  <th scope="col" className="pr-4 text-left">
                    Antes
                  </th>
                  <th scope="col" className="text-left">
                    Depois
                  </th>
                </tr>
              </thead>
              <tbody>
                {p.prices.map((c) => (
                  <tr key={`${c.item}|${c.priceList}`}>
                    <td className="pr-4">{c.item}</td>
                    <td className="pr-4">{c.priceList}</td>
                    <td className="pr-4">{money(c.before)}</td>
                    <td>{money(c.after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </div>
  );
}
