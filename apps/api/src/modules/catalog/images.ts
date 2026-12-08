import sharp from 'sharp';
import { IMAGE_WIDTHS, type ImageWidth } from '@comanda/contract';

/** Product image aspect ratio: 4:3, the same on every screen (equal cards). */
const ASPECT = 3 / 4;
/** Against "decompression bombs": a small PNG that opens at 100 000 × 100 000 px. */
const MAX_INPUT_PIXELS = 40_000_000;
const ACCEPTED_FORMATS: readonly string[] = ['jpeg', 'png', 'webp'];

export class UnsupportedImageError extends Error {}

/** The storage key of one width of an image. */
export function imageKey(imageId: string, width: ImageWidth): string {
  return `products/${imageId}/${width}.webp`;
}

/**
 * Converts the uploaded image into the three WebP widths, cropped to 4:3 from the centre.
 *
 * - The format is decided by the CONTENT (the first bytes), not by the `Content-Type`
 *   or the name: a "PNG" that is not a PNG is refused.
 * - `rotate()` without arguments applies the EXIF orientation (portrait phone photos).
 * - sharp does not copy metadata to the output unless asked: the EXIF (which may hold
 *   the GPS location where the photo was taken) is left behind.
 *
 * It runs synchronously in the request (a fraction of a second for 5 MB). The plan's
 * alternative, a worker queue, is for when images are larger or many at once.
 */
export async function toWebpVariants(input: Buffer): Promise<Map<ImageWidth, Buffer>> {
  let format: string | undefined;
  try {
    ({ format } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata());
  } catch {
    throw new UnsupportedImageError('O ficheiro não é uma imagem válida');
  }
  if (!format || !ACCEPTED_FORMATS.includes(format)) {
    throw new UnsupportedImageError('Só JPEG, PNG ou WebP');
  }
  const variants = new Map<ImageWidth, Buffer>();
  for (const width of IMAGE_WIDTHS) {
    const output = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize(width, Math.round(width * ASPECT), { fit: 'cover', position: 'centre' })
      .webp({ quality: 80 })
      .toBuffer();
    variants.set(width, output);
  }
  return variants;
}
