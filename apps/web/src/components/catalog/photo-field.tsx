'use client';

import { useEffect, useId, useState, type ChangeEvent } from 'react';
import { IMAGE_UPLOAD_TYPES, type Product } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';
import { ProductImage } from '@/components/menu/product-image';

/** O que se envia: 1280×960 (4:3), o dobro da largura com que a foto aparece no quiosque. */
const OUT_WIDTH = 1280;
const OUT_HEIGHT = 960;
const ACCEPTED: readonly string[] = IMAGE_UPLOAD_TYPES;

/**
 * Corta a foto a 4:3 pelo centro e reduz para 1280×960, num <canvas>. Uma foto de
 * telemóvel com 5–10 MB fica com uns 200 KB: o envio é rápido, e o servidor recebe
 * sempre o mesmo formato. (O servidor volta a cortar e a converter: nunca confia no
 * browser.) `imageOrientation: 'from-image'` aplica a rotação do EXIF.
 */
async function cropTo43(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.max(OUT_WIDTH / bitmap.width, OUT_HEIGHT / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  const canvas = document.createElement('canvas');
  canvas.width = OUT_WIDTH;
  canvas.height = OUT_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas');
  context.drawImage(bitmap, (OUT_WIDTH - width) / 2, (OUT_HEIGHT - height) / 2, width, height);
  bitmap.close();
  return new Promise((resolve, reject) => {
    // WebP onde o browser o sabe gerar; senão o browser devolve PNG (também aceite).
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('toBlob'))),
      'image/webp',
      0.9,
    );
  });
}

/**
 * A foto do produto: escolher um ficheiro (File API), ver como fica cortada, e só depois
 * guardar. A foto só chega às lojas quando se publicar o menu.
 */
export function PhotoField({
  orgId,
  product,
  onSaved,
}: {
  orgId: string;
  product: Product;
  onSaved: (product: Product) => void;
}) {
  const headingId = useId();
  const inputId = useId();
  const hintId = useId();
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // O URL temporário da pré-visualização ocupa memória até ser libertado.
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  async function onPick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setError(null);
    setStatus(null);
    if (!file) return;
    if (!ACCEPTED.includes(file.type)) {
      setError('Escolha uma foto em JPEG, PNG ou WebP.');
      return;
    }
    try {
      const blob = await cropTo43(file);
      setPreview({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setError('Não foi possível abrir esta imagem.');
    }
  }

  async function save(action: () => Promise<Product>, message: string) {
    setPending(true);
    setError(null);
    try {
      const updated = await action();
      setPreview(null);
      setStatus(message);
      onSaved(updated);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h3 id={headingId} className="text-lg font-medium">
        Foto
      </h3>
      <div className="flex flex-wrap items-start gap-4">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element -- pré-visualização local (blob:), não passa pelo servidor
          <img
            src={preview.url}
            alt={`Pré-visualização da nova foto de ${product.name}`}
            className="aspect-[4/3] w-64 rounded-md object-cover"
          />
        ) : product.imageId ? (
          <ProductImage imageId={product.imageId} sizes="256px" className="w-64" />
        ) : (
          <span className="flex aspect-[4/3] w-64 items-center justify-center rounded-md bg-muted text-muted-foreground">
            Sem foto
          </span>
        )}
        <div className="flex flex-col gap-2">
          <label htmlFor={inputId} className="text-sm font-medium">
            Escolher foto de {product.name}
          </label>
          <input
            id={inputId}
            type="file"
            accept={IMAGE_UPLOAD_TYPES.join(',')}
            aria-describedby={hintId}
            onChange={(e) => void onPick(e)}
          />
          <p id={hintId} className="text-sm text-muted-foreground">
            JPEG, PNG ou WebP. É cortada a 4:3 pelo centro.
          </p>
          {preview && (
            <span className="flex gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  void save(
                    () => api.uploadImage(orgId, product.id, preview.blob),
                    'Foto guardada. Publique o menu para a mostrar nas lojas.',
                  )
                }
                className="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                Guardar foto
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded-md border px-4 py-2 hover:bg-accent"
              >
                Cancelar
              </button>
            </span>
          )}
          {!preview && product.imageId && (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                void save(() => api.removeImage(orgId, product.id), 'Foto retirada do rascunho.')
              }
              className="self-start rounded-md border px-3 py-1 text-sm text-danger hover:bg-accent"
            >
              Tirar a foto
            </button>
          )}
        </div>
      </div>
      <p role="alert" className="min-h-5 text-sm text-danger">
        {error}
      </p>
      <p role="status" className="text-sm text-success">
        {status}
      </p>
    </section>
  );
}
