import { open } from 'node:fs/promises';

const MAX_THUMBNAIL_EDGE = 512;
const MAX_THUMBNAIL_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_THUMBNAIL_INPUT_PIXELS = 16 * 1024 * 1024;
const MAX_CONCURRENT_THUMBNAILS = 2;

// Grid, picker and detail can ask for the same thumbnail simultaneously.
// Share only in-flight work (no persistent cache), and bound the number of
// full decoded input buffers alive at once on low-memory Windows machines.
const inFlight = new Map<string, Promise<Buffer | null>>();
let active = 0;
const waiting: Array<() => void> = [];

async function withThumbnailSlot(task: () => Promise<Buffer | null>): Promise<Buffer | null> {
  if (active < MAX_CONCURRENT_THUMBNAILS) active += 1;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await task();
  } finally {
    const next = waiting.shift();
    if (next) next(); // transfer this slot directly to a queued caller
    else active -= 1;
  }
}

// Pass a bounded Buffer rather than a filename to sharp. libvips caches
// opened image files, which can hold a Windows file lock after conversion
// and prevent deleting or replacing an asset. Read and close it ourselves.
async function readThumbnailInput(filePath: string, size: number, mtimeMs: number): Promise<Buffer | null> {
  const handle = await open(filePath, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size !== size || info.mtimeMs !== mtimeMs) return null;
    const bytes = Buffer.allocUnsafe(size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    // If the file was concurrently truncated or grew, fall back to the raw
    // route; never hand a partial or more-than-bounded input to the decoder.
    return offset === size ? bytes.subarray(0, size) : null;
  } finally {
    await handle.close();
  }
}

/**
 * Generate a smaller rendition of common static raster formats instead of
 * streaming each original into the tiny Library grid. Return null to keep
 * original-byte behavior for unsupported formats, animation, very large
 * input, or a decoder failure.
 */
export function createLibraryThumbnail(
  filePath: string,
  mime: string | undefined,
  size: number,
  mtimeMs: number,
): Promise<Buffer | null> {
  const format = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpeg' : null;
  if (!format || size <= 0 || size > MAX_THUMBNAIL_INPUT_BYTES) return Promise.resolve(null);
  const key = JSON.stringify([filePath, format, size, mtimeMs]);
  const existing = inFlight.get(key);
  if (existing) return existing;

  const result = withThumbnailSlot(async () => {
    try {
      const bytes = await readThumbnailInput(filePath, size, mtimeMs);
      if (!bytes) return null;
      // Lazy import: the original remains available even if a platform's
      // native image decoder cannot be loaded.
      const { default: sharp } = await import('sharp');
      const image = sharp(bytes, { limitInputPixels: MAX_THUMBNAIL_INPUT_PIXELS });
      const meta = await image.metadata();
      if (meta.format !== format || (meta.pages ?? 1) > 1 || !meta.width || !meta.height) return null;
      if (Math.max(meta.width, meta.height) <= MAX_THUMBNAIL_EDGE) return null;
      const thumbnail = await image.autoOrient()
        .resize(MAX_THUMBNAIL_EDGE, MAX_THUMBNAIL_EDGE, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
      return thumbnail.length < size ? thumbnail : null;
    } catch {
      return null;
    }
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, result);
  return result;
}
