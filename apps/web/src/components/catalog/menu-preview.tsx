'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { MenuPreview, Store } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';
import { ALLERGEN_LABEL, formatMoney } from '@/lib/format';
import { ProductImage } from '@/components/menu/product-image';

/**
 * O menu "como o cliente vê" numa loja, de um rascunho ou de uma versão que ainda não
 * está em vigor. Só leitura: nada vai para um carrinho, e um aviso no topo diz que os
 * clientes ainda não veem isto.
 */
export function MenuPreviewScreen({
  orgId,
  storeId,
  version,
}: {
  orgId: string;
  storeId: string;
  version: string;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<MenuPreview | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.menuPreview(orgId, storeId, version), api.listStores(orgId)]).then(
      ([p, list]) => {
        if (cancelled) return;
        setError(null);
        setPreview(p);
        setStores(list.items);
      },
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [orgId, storeId, version]);

  const back = `/admin/catalog?org=${orgId}`;
  return (
    <>
      <Link href={back} className="text-sm text-primary underline">
        Voltar ao catálogo
      </Link>
      <div role="note" className="rounded-lg border border-warning bg-warning/10 p-3">
        <strong>Pré-visualização.</strong>{' '}
        {version === 'draft'
          ? 'Este é o rascunho: os clientes só o veem depois de publicar.'
          : 'Esta versão não é a que está em vigor: os clientes não a veem agora.'}
      </div>
      {stores.length > 1 && (
        <div className="flex items-center gap-2">
          <label htmlFor="preview-store" className="text-sm font-medium">
            Loja
          </label>
          <select
            id="preview-store"
            value={storeId}
            onChange={(e) =>
              router.replace(
                `/admin/catalog/preview?org=${orgId}&store=${e.target.value}&version=${version}`,
              )
            }
            className="rounded-md border border-input bg-background px-3 py-1.5"
          >
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!preview && !error && <p role="status">A carregar…</p>}
      {preview && (
        <>
          <header>
            <p className="text-sm text-muted-foreground">{preview.menu.organization.name}</p>
            <h1 className="text-3xl font-semibold">{preview.menu.store.name}</h1>
          </header>
          {preview.menu.categories.length === 0 && (
            <p>Nenhum produto tem preço na tabela desta loja.</p>
          )}
          {preview.menu.categories.map((category) => (
            <section
              key={category.id}
              aria-labelledby={`preview-${category.id}`}
              className="flex flex-col gap-3"
            >
              <h2 id={`preview-${category.id}`} className="text-xl font-semibold">
                {category.name}
              </h2>
              <ul className="flex flex-col gap-3">
                {category.products.map((product) => (
                  <li key={product.id} className="flex gap-3 rounded-lg border bg-card p-4">
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex items-baseline justify-between gap-4">
                        <span className="font-medium">{product.name}</span>
                        <span className="font-semibold whitespace-nowrap">
                          {product.soldOut
                            ? 'Esgotado'
                            : formatMoney(product.priceCents, preview.menu.currency)}
                        </span>
                      </span>
                      {product.description && (
                        <span className="text-sm text-muted-foreground">{product.description}</span>
                      )}
                      {product.allergens.length > 0 && (
                        <span className="text-xs text-muted-foreground">
                          Alérgenos: {product.allergens.map((a) => ALLERGEN_LABEL[a]).join(', ')}
                        </span>
                      )}
                    </span>
                    {product.imageId && (
                      <ProductImage
                        imageId={product.imageId}
                        sizes="112px"
                        className="w-28 shrink-0"
                      />
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </>
  );
}
