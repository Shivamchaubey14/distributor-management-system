/**
 * Product photos (ADR-16): an upload of at most 2 MB (NFR-SEC-07), JPEG,
 * PNG or WebP as its content says (not its name or declared type), turned
 * into WebP at 128, 384 and 768 px wide so phones on slow networks get a
 * small file.
 *
 * Written as a job (input in, stored files out) so it can move into the
 * background worker when the queue arrives (milestone 3.8); until then the
 * upload request runs it, which takes well under a second for 2 MB.
 */
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { AppError } from '../../core/http/errors';
import type { FileStore } from '../../core/storage';

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_IMAGES = 5;
export const SIZES = [128, 384, 768] as const;
const FORMATS = new Set(['jpeg', 'png', 'webp']);

export interface ProcessedImage {
  /** The large copy's key (the record's storage key). */
  storageKey: string;
  /** Key per width: { "128": …, "384": …, "768": … }. */
  variants: Record<string, string>;
}

export async function processProductImage(
  store: FileStore,
  productId: number,
  input: Buffer,
): Promise<ProcessedImage> {
  if (input.length > MAX_IMAGE_BYTES)
    throw new AppError(413, 'FILE_TOO_LARGE', 'Photos can be up to 2 MB');
  let format: string | undefined;
  try {
    ({ format } = await sharp(input).metadata());
  } catch {
    format = undefined;
  }
  // The content decides, so a renamed file of another kind is refused.
  if (!format || !FORMATS.has(format))
    throw new AppError(415, 'FILE_TYPE_NOT_ALLOWED', 'Upload a JPEG, PNG or WebP photo');
  const id = randomUUID();
  const variants: Record<string, string> = {};
  for (const width of SIZES) {
    const out = await sharp(input)
      .rotate() // honour the camera's orientation
      .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    const key = `products/${productId}/${id}-${width}.webp`;
    await store.put(key, out, 'image/webp');
    variants[String(width)] = key;
  }
  return { storageKey: variants['768']!, variants };
}

export async function deleteProductImageFiles(
  store: FileStore,
  image: { storageKey: string; variants: unknown },
): Promise<void> {
  const keys = new Set([
    image.storageKey,
    ...Object.values((image.variants ?? {}) as Record<string, string>),
  ]);
  await Promise.all([...keys].map((k) => store.delete(k)));
}
