import { IMAGE_WIDTHS, imageUrl } from '@comanda/contract';
import { cn } from '@comanda/ui/lib/utils';

/**
 * A foto de um produto, em WebP 4:3. O `srcset` lista as três larguras guardadas e o
 * `sizes` diz ao browser a largura com que a foto vai aparecer: ele escolhe a mais
 * pequena que chega para o ecrã (e para a densidade de píxeis). Um telemóvel com a
 * miniatura de 112 px descarrega a de 320, e não a de 960.
 *
 * `alt=""`: a foto é decorativa, porque o nome do produto já está escrito ao lado. Um
 * `alt` com o nome fazia o leitor de ecrã dizê-lo duas vezes.
 */
export function ProductImage({
  imageId,
  sizes,
  className,
}: {
  imageId: string;
  sizes: string;
  className?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- as larguras já vêm prontas da API (WebP, cache imutável); o <Image> do Next voltaria a convertê-las
    <img
      src={imageUrl(imageId, 640)}
      srcSet={IMAGE_WIDTHS.map((w) => `${imageUrl(imageId, w)} ${w}w`).join(', ')}
      sizes={sizes}
      alt=""
      loading="lazy"
      decoding="async"
      width={640}
      height={480}
      className={cn('aspect-[4/3] rounded-md bg-muted object-cover', className)}
    />
  );
}
