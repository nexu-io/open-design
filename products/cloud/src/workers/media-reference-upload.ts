import sharp, { type Metadata } from 'sharp';
import {
  OPEN_DESIGN_JOB_UPLOAD_BUDGET_BYTES,
  OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES,
  OPEN_DESIGN_UPLOAD_SOFT_BUDGET_BYTES,
} from '../../shared/asset-limits.ts';
import type { Logger } from '../infra/logger.ts';
import { GatewayError } from '../services/model-gateway.ts';

const RASTER_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/avif',
  'image/tiff',
  'image/gif',
  'image/bmp',
]);

const AMR_NATIVE_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const COMPRESSION_MAX_EDGES = [4096, 2048, 1600, 1280, 1024, 768] as const;
const WEBP_QUALITIES = [86, 78, 68, 56] as const;
const JPEG_QUALITIES = [86, 76, 66, 54] as const;
const MIN_PER_IMAGE_SOFT_BUDGET_BYTES = 2 * 1024 * 1024;
/** Generous 100 MP pixel cap (covers 8K/10K references) while preventing decompression bombs in worker-media. */
const MAX_REFERENCE_ADAPT_INPUT_PIXELS = 100_000_000;
const REFERENCE_ADAPT_TIMEOUT_SECONDS = 15;

export interface PrepareCloudMediaReferenceInput {
  readonly bytes: Buffer;
  readonly mimeType: string;
  /** Upload byte budget for adapted images. The 30 MiB source limit always applies before decoding. */
  readonly maxBytes?: number;
  readonly softBudgetBytes?: number;
  /** The SDK adapter fits native images once, using the final upload limit. */
  readonly deferNativeCompression?: boolean;
  /** Format conversion must keep paired frames and coordinate-based edits aligned. */
  readonly preserveDimensions?: boolean;
  readonly logger?: Pick<Logger, 'info' | 'warn'>;
  readonly jobId?: string;
}

export interface PreparedCloudMediaReference {
  readonly bytes: Buffer;
  readonly mimeType: string;
  readonly compressed: boolean;
}

/**
 * Computes the per-reference soft byte budget for a multi-reference cloud job,
 * matching the desktop OpenDesign upload envelope (8 MiB/image, 32 MiB/job).
 */
export function computeCloudPerReferenceBudget(
  referenceCount: number,
  maxBytes: number = OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES,
): number {
  const count = Math.max(1, Math.trunc(referenceCount));
  const jobShare = Math.floor(OPEN_DESIGN_JOB_UPLOAD_BUDGET_BYTES / count);
  const softCap = Math.min(OPEN_DESIGN_UPLOAD_SOFT_BUDGET_BYTES, Math.max(MIN_PER_IMAGE_SOFT_BUDGET_BYTES, jobShare));
  return Math.max(1, Math.min(softCap, maxBytes));
}

function normalizeMime(raw: string): string {
  const base = raw.trim().toLowerCase().split(';')[0] ?? '';
  return base === 'image/jpg' ? 'image/jpeg' : base;
}

function buildEdgeLadder(originalMaxEdge: number | undefined): readonly (number | undefined)[] {
  if (!originalMaxEdge || !Number.isFinite(originalMaxEdge) || originalMaxEdge <= 0) {
    return COMPRESSION_MAX_EDGES;
  }
  const edges: number[] = [];
  for (const edge of COMPRESSION_MAX_EDGES) {
    const clamped = Math.min(edge, originalMaxEdge);
    if (!edges.includes(clamped)) edges.push(clamped);
  }
  return edges;
}

/**
 * Prepares a cloud reference image for OpenDesign AMR upload:
 * - Passes AMR-native images (`png`, `jpeg`, `webp`) within the soft budget through untouched.
 * - Compresses oversized (> soft budget) or non-native raster images via Sharp (preserving alpha via WebP)
 *   to fit within `softBudgetBytes` (and always `<= maxBytes`, defaulting to 30 MiB).
 * - Fails open with the original bytes if `bytes <= maxBytes` and Sharp cannot decode (e.g. non-raster mock data),
 *   and fails closed with `GatewayError('asset_too_large')` if the payload still exceeds `maxBytes`.
 */
export async function prepareCloudMediaReferenceForUpload(
  input: PrepareCloudMediaReferenceInput,
): Promise<PreparedCloudMediaReference> {
  const { bytes, logger, jobId } = input;
  const maxBytes = input.maxBytes ?? OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES;
  const targetBytes = Math.min(input.softBudgetBytes ?? OPEN_DESIGN_UPLOAD_SOFT_BUDGET_BYTES, maxBytes);
  const normalizedMime = normalizeMime(input.mimeType);

  if (bytes.byteLength > OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES) {
    throw new GatewayError('asset_too_large', undefined, { status: 413, retryable: false });
  }
  if (bytes.byteLength === 0 || !RASTER_IMAGE_MIME_TYPES.has(normalizedMime)) {
    return { bytes, mimeType: input.mimeType, compressed: false };
  }

  const isAmrNative = AMR_NATIVE_IMAGE_MIME_TYPES.has(normalizedMime);
  if (isAmrNative && bytes.byteLength <= (input.deferNativeCompression ? maxBytes : targetBytes)) {
    return { bytes, mimeType: normalizedMime, compressed: false };
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(bytes, { limitInputPixels: MAX_REFERENCE_ADAPT_INPUT_PIXELS })
      .timeout({ seconds: REFERENCE_ADAPT_TIMEOUT_SECONDS })
      .metadata();
  } catch (error) {
    if (bytes.byteLength <= maxBytes && isAmrNative) {
      return { bytes, mimeType: normalizedMime, compressed: false };
    }
    logger?.warn('Failed to decode oversized reference image for upload adaptation', {
      ...(jobId ? { jobId } : {}),
      sizeBytes: bytes.byteLength,
      mimeType: normalizedMime,
      error: error instanceof Error ? error.message : String(error),
    });
    if (bytes.byteLength <= maxBytes) {
      throw new GatewayError('unsupported_media_type', undefined, { status: 400, retryable: false });
    }
    throw new GatewayError(
      'asset_too_large',
      `Reference upload must be between 1 and ${maxBytes} bytes`,
      { status: 400 },
    );
  }

  const hasAlpha = Boolean(metadata.hasAlpha);
  const deadline = Date.now() + REFERENCE_ADAPT_TIMEOUT_SECONDS * 1000;
  const originalMaxEdge =
    typeof metadata.width === 'number' && typeof metadata.height === 'number'
      ? Math.max(metadata.width, metadata.height)
      : undefined;
  const edges = input.preserveDimensions ? [undefined] : buildEdgeLadder(originalMaxEdge);

  let smallest: PreparedCloudMediaReference | undefined;

  const tryEncode = async (
    edge: number | undefined,
    format: 'webp' | 'jpeg',
    quality: number,
  ): Promise<PreparedCloudMediaReference | undefined> => {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) throw new Error('Reference adaptation time budget exhausted');
    const pipeline = sharp(bytes, { limitInputPixels: MAX_REFERENCE_ADAPT_INPUT_PIXELS })
      .timeout({ seconds: Math.ceil(remainingMs / 1000) })
      // Encoding strips EXIF. Preserve the displayed coordinates even when resizing is disabled.
      .autoOrient();
    if (edge !== undefined && (!originalMaxEdge || originalMaxEdge > edge)) {
      pipeline.resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true });
    }
    const encoded =
      format === 'webp'
        ? await pipeline
            .webp({ quality, ...(hasAlpha ? { alphaQuality: quality >= 78 ? 100 : 88 } : {}), effort: 3 })
            .toBuffer()
        : await pipeline.jpeg({ quality, mozjpeg: true }).toBuffer();
    if (encoded.byteLength === 0) return undefined;
    const candidate: PreparedCloudMediaReference = {
      bytes: encoded,
      mimeType: format === 'webp' ? 'image/webp' : 'image/jpeg',
      compressed: true,
    };
    if (!smallest || candidate.bytes.byteLength < smallest.bytes.byteLength) {
      smallest = candidate;
    }
    return candidate.bytes.byteLength <= targetBytes ? candidate : undefined;
  };

  try {
    for (const edge of edges) {
      for (const quality of WEBP_QUALITIES) {
        const hit = await tryEncode(edge, 'webp', quality);
        if (hit) {
          logger?.info('Adapted oversized reference image before OpenDesign upload', {
            ...(jobId ? { jobId } : {}),
            originalBytes: bytes.byteLength,
            compressedBytes: hit.bytes.byteLength,
            originalMimeType: normalizedMime,
            mimeType: hit.mimeType,
          });
          return hit;
        }
      }
      if (!hasAlpha) {
        for (const quality of JPEG_QUALITIES) {
          const hit = await tryEncode(edge, 'jpeg', quality);
          if (hit) {
            logger?.info('Adapted oversized reference image before OpenDesign upload', {
              ...(jobId ? { jobId } : {}),
              originalBytes: bytes.byteLength,
              compressedBytes: hit.bytes.byteLength,
              originalMimeType: normalizedMime,
              mimeType: hit.mimeType,
            });
            return hit;
          }
        }
      }
    }
  } catch (error) {
    logger?.warn('Error while adapting reference image for OpenDesign upload', {
      ...(jobId ? { jobId } : {}),
      sizeBytes: bytes.byteLength,
      mimeType: normalizedMime,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  if (
    smallest &&
    smallest.bytes.byteLength <= maxBytes &&
    (!isAmrNative || bytes.byteLength > maxBytes || smallest.bytes.byteLength < bytes.byteLength)
  ) {
    logger?.info('Adapted oversized reference image within OpenDesign max cap', {
      ...(jobId ? { jobId } : {}),
      originalBytes: bytes.byteLength,
      compressedBytes: smallest.bytes.byteLength,
      originalMimeType: normalizedMime,
      mimeType: smallest.mimeType,
    });
    return smallest;
  }

  if (bytes.byteLength <= maxBytes && isAmrNative) {
    return { bytes, mimeType: normalizedMime, compressed: false };
  }

  throw new GatewayError(
    'asset_too_large',
    `Reference upload must be between 1 and ${maxBytes} bytes`,
    { status: 400 },
  );
}
