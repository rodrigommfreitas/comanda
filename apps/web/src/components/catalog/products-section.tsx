'use client';

import { useState } from 'react';
import type { Product } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { FormError } from '@/components/form';
import { ProductImage } from '@/components/menu/product-image';
import type { CatalogData } from './catalog-editor';
import { MoveButtons } from './catalog-editor';
import { ProductDialog, toInput } from './product-dialog';
import { reorder } from './reorder';

const button = 'rounded-md border px-3 py-1 text-sm hover:bg-accent disabled:opacity-50';

/** Os produtos do rascunho, por categoria e pela ordem, com editar, ordenar e arquivar. */
export function ProductsSection({
  orgId,
  data,
  onChange,
}: {
  orgId: string;
  data: CatalogData;
  onChange: () => void;
}) {
  // null = fechado; { product: null } = novo produto.
  const [editing, setEditing] = useState<{ product: Product | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { currency } = data.organization;

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      onChange();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  /** Os preços, em texto: "Lisboa 6,50 € · Aeroporto sem preço". */
  const priceSummary = (product: Product) =>
    data.priceLists
      .map((list) => {
        const cents = product.prices.find((p) => p.priceListId === list.id)?.cents;
        return `${list.name} ${cents === undefined ? 'sem preço' : formatMoney(cents, currency)}`;
      })
      .join(' · ');

  return (
    <>
      <button
        type="button"
        onClick={() => setEditing({ product: null })}
        disabled={data.categories.length === 0}
        className="self-start rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
      >
        Novo produto
      </button>
      {data.categories.length === 0 && (
        <p className="text-sm text-muted-foreground">Crie primeiro uma categoria.</p>
      )}
      <FormError message={error} />

      {data.categories.map((category) => {
        const products = data.products
          .filter((p) => p.categoryId === category.id)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'pt'));
        const headingId = `products-${category.id}`;
        return (
          <section key={category.id} aria-labelledby={headingId} className="flex flex-col gap-2">
            <h3 id={headingId} className="font-medium text-muted-foreground">
              {category.name}
            </h3>
            {products.length === 0 && <p className="text-sm text-muted-foreground">Vazia.</p>}
            <ol aria-label={`Produtos de ${category.name}`} className="flex flex-col gap-2">
              {products.map((product, i) => (
                <li
                  key={product.id}
                  className="flex flex-wrap items-center gap-3 rounded-md border bg-background p-2"
                >
                  {product.imageId ? (
                    <ProductImage imageId={product.imageId} sizes="64px" className="w-16" />
                  ) : (
                    <span className="flex aspect-[4/3] w-16 items-center justify-center rounded-md bg-muted text-xs text-muted-foreground">
                      Sem foto
                    </span>
                  )}
                  <span className="flex min-w-48 flex-1 flex-col">
                    <strong>{product.name}</strong>
                    <span className="text-sm text-muted-foreground">{priceSummary(product)}</span>
                  </span>
                  <span className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={button}
                      onClick={() => setEditing({ product })}
                    >
                      Editar<span className="sr-only"> {product.name}</span>
                    </button>
                    <MoveButtons
                      name={product.name}
                      first={i === 0}
                      last={i === products.length - 1}
                      onMove={(delta) =>
                        void run(async () => {
                          // O PUT substitui o produto: envia-se tudo, com a ordem nova.
                          for (const { item, sortOrder } of reorder(products, i, delta)) {
                            await api.updateProduct(orgId, item.id, toInput(item, { sortOrder }));
                          }
                        })
                      }
                    />
                    <button
                      type="button"
                      className={`${button} text-danger`}
                      onClick={() => void run(() => api.archiveProduct(orgId, product.id))}
                    >
                      Arquivar<span className="sr-only"> {product.name}</span>
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        );
      })}

      {editing && (
        <ProductDialog
          // Um diálogo novo para cada produto: o estado do formulário começa do zero.
          key={editing.product?.id ?? 'new'}
          orgId={orgId}
          data={data}
          initial={editing.product}
          onSaved={onChange}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
