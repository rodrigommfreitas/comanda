import { IMAGE_WIDTHS, imageUrl } from '@comanda/contract';
import { cn } from '@comanda/ui/lib/utils';

/**
 * A product image, in 4:3 WebP. The `srcset` lists the three stored widths and `sizes`
 * tells the browser the width the image will be shown at: it picks the smallest that is
 * enough for the screen (and the pixel density). A phone with the 112 px thumbnail
 * downloads the 320 one, not the 960.
 *
 * `alt=""`: the image is decorative, because the product name is already written next to it.
 * An `alt` with the name would make the screen reader say it twice.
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
    // eslint-disable-next-line @next/next/no-img-element -- the widths already come ready from the API (WebP, immutable cache); Next's <Image> would convert them again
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
