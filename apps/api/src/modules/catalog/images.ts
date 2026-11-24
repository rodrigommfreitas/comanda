import sharp from 'sharp';
import { IMAGE_WIDTHS, type ImageWidth } from '@comanda/contract';

/** Proporção das fotos dos produtos: 4:3, a mesma em todos os ecrãs (cartões iguais). */
const ASPECT = 3 / 4;
/** Contra "bombas de descompressão": um PNG pequeno que se abre em 100 000 × 100 000 px. */
const MAX_INPUT_PIXELS = 40_000_000;
const ACCEPTED_FORMATS: readonly string[] = ['jpeg', 'png', 'webp'];

export class UnsupportedImageError extends Error {}

/** A chave de uma largura de uma foto no armazenamento. */
export function imageKey(imageId: string, width: ImageWidth): string {
  return `products/${imageId}/${width}.webp`;
}

/**
 * Converte a foto enviada nas três larguras em WebP, cortadas a 4:3 pelo centro.
 *
 * - O formato decide-se pelo CONTEÚDO (os primeiros bytes), e não pelo `Content-Type`
 *   nem pelo nome: um "PNG" que não é PNG é recusado.
 * - `rotate()` sem argumentos aplica a orientação do EXIF (fotos de telemóvel ao alto).
 * - O sharp não copia metadados para a saída, a não ser que se peça: o EXIF (que pode ter
 *   a localização GPS de onde a foto foi tirada) fica para trás.
 *
 * É síncrono no pedido (uma fração de segundo para 5 MB). A alternativa do plano, uma
 * fila no worker, fica para quando as fotos forem maiores ou muitas de uma vez.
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
