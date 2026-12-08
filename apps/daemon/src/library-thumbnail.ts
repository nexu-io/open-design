const MAX_THUMBNAIL_EDGE = 512;
const MAX_THUMBNAIL_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_THUMBNAIL_INPUT_PIXELS = 16 * 1024 * 1024;

/**
 * The Library grid previously streamed each original raster into a tiny
 * card. A burst of those reads can saturate the desktop loopback connection
 * pool before the user opens a full-size preview. Generate a bounded,
 * smaller representation of the common static raster formats instead.
 * Return null to preserve original-byte behavior for unsupported formats,
 * animation, very large input, or a decoder failure.
 */
export async function createLibraryThumbnail(
  filePath: string,
  mime: string | undefined,
  size: number,
): Promise<Buffer | null> {
  const format = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpeg' : null;
  if (!format || size > MAX_THUMBNAIL_INPUT_BYTES) return null;
  try {
    // Lazy import: the original image remains available even if a platform's
    // native image decoder cannot be loaded.
    const { default: sharp } = await import('sharp');
    const image = sharp(filePath, { limitInputPixels: MAX_THUMBNAIL_INPUT_PIXELS });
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
}
