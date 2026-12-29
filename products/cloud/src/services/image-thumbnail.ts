import sharp from 'sharp';
import {
  ASSET_THUMBNAIL_SPEC_WIDTHS,
  type AssetThumbnailSpec,
} from '../../shared/asset-library.ts';

export type ThumbnailFormat = 'jpeg' | 'webp';

/**
 * Inline thumbnail resource envelope for one API replica:
 * - Up to 2 concurrent renders (`MAX_INLINE_THUMBNAIL_CONCURRENCY = 2`)
 * - Up to 25 MiB compressed source + 16 Mi decoded pixels (4096×4096 ≈ 64 MiB RGBA in libvips) per slot
 * - Peak transient memory stays bounded around ~178 MiB per replica; larger/burst sources shed to `worker-media`.
 */
export const MAX_INLINE_THUMBNAIL_SOURCE_BYTES = 25 * 1024 * 1024;

/** Maximum decoded pixel count allowed for synchronous inline thumbnail rendering in the API process (4096×4096 = 16 Mi pixels ≈ 64 MiB RGBA). */
export const MAX_INLINE_THUMBNAIL_INPUT_PIXELS = 4096 * 4096;

/** Upper bound (seconds) on synchronous inline `sharp` thumbnail execution in the API process. */
export const INLINE_THUMBNAIL_TIMEOUT_SECONDS = 5;

/** Upper bound on concurrent `sharp` thumbnail renders inside one API process. */
export const MAX_INLINE_THUMBNAIL_CONCURRENCY = 2;

/** Maximum queued inline thumbnail requests waiting for a concurrency slot before shedding load to worker-media. */
export const MAX_INLINE_THUMBNAIL_WAITERS = 6;

const INLINE_RASTER_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/avif',
  'image/tiff',
]);

export function isKnownThumbnailSpec(spec: string): spec is AssetThumbnailSpec {
  return Object.prototype.hasOwnProperty.call(ASSET_THUMBNAIL_SPEC_WIDTHS, spec);
}

export function thumbnailFormatForSpec(spec: string): ThumbnailFormat {
  return spec.endsWith('_webp') ? 'webp' : 'jpeg';
}

export function thumbnailContentTypeForSpec(spec: string): 'image/webp' | 'image/jpeg' {
  return thumbnailFormatForSpec(spec) === 'webp' ? 'image/webp' : 'image/jpeg';
}

export function thumbnailWidthForSpec(spec: string, requestedWidth?: number): number {
  if (isKnownThumbnailSpec(spec)) {
    return ASSET_THUMBNAIL_SPEC_WIDTHS[spec];
  }
  if (typeof requestedWidth === 'number' && Number.isFinite(requestedWidth) && requestedWidth > 0) {
    return Math.max(32, Math.min(2048, Math.round(requestedWidth)));
  }
  return 320;
}

export function isInlineThumbnailEligible(spec: string, mimeType: string, sizeBytes: number): boolean {
  return (
    isKnownThumbnailSpec(spec) &&
    INLINE_RASTER_MIME_TYPES.has(mimeType.toLowerCase()) &&
    sizeBytes > 0 &&
    sizeBytes <= MAX_INLINE_THUMBNAIL_SOURCE_BYTES
  );
}

export function thumbnailEtag(sha256: string, spec: string): string {
  return `"thumb:${spec}:${sha256}"`;
}

/**
 * RFC 9110 weak comparison for `If-None-Match` against a single entity tag.
 */
export function matchesIfNoneMatch(
  headerValue: string | null | undefined,
  etag: string,
  options: { allowWildcard?: boolean } = {},
): boolean {
  if (!headerValue) return false;
  const trimmed = headerValue.trim();
  if (!trimmed) return false;
  if (trimmed === '*') return options.allowWildcard !== false;
  const normalize = (tag: string) => tag.trim().replace(/^W\//, '');
  const target = normalize(etag);
  return trimmed.split(',').some((candidate) => normalize(candidate) === target);
}

/**
 * Resize an image from a file path or buffer into a compressed WebP (alpha-preserving) or JPEG thumbnail.
 */
export async function renderImageThumbnailBuffer(
  source: string | Buffer,
  options: {
    width: number;
    height?: number;
    format?: ThumbnailFormat;
    limitInputPixels?: number;
    timeoutSeconds?: number;
  },
): Promise<Buffer> {
  const format = options.format ?? 'jpeg';
  const pipeline = sharp(
    source,
    options.limitInputPixels !== undefined ? { limitInputPixels: options.limitInputPixels } : undefined,
  );
  if (options.timeoutSeconds !== undefined && options.timeoutSeconds > 0) {
    pipeline.timeout({ seconds: options.timeoutSeconds });
  }
  pipeline
    .rotate()
    .resize({
      width: options.width,
      ...(options.height ? { height: options.height } : {}),
      fit: 'inside',
      withoutEnlargement: true,
    });
  if (format === 'webp') {
    return pipeline.webp({ quality: 82, alphaQuality: 90, effort: 3 }).toBuffer();
  }
  return pipeline.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
}
