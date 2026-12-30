import { createRequire } from 'node:module';
import { OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES } from '../../shared/asset-limits.ts';
import { detectRasterImageMime } from '../../shared/raster-image-mime.ts';

export interface ReferenceUpload {
  bytes: Buffer;
  mimeType: string;
  idempotencyKey: string;
  preserveDimensions?: boolean;
  /** Share of the job upload budget. The original can still fit the hard limit. */
  softBudgetBytes?: number;
  /** The worker already converted a non-native format against the same budget. */
  alreadyAdapted?: boolean;
}

// Only ordinary reference images may be rescaled. Keep paired frames and
// coordinate-based edits aligned, including masks already uploaded to AMR.
export function preserveReferenceDimensions(
  { parameters, modality, references }: { parameters: Record<string, unknown>; modality: string; references: readonly unknown[] },
  role?: string,
): boolean {
  // buildAmrVideoSubmitPayload treats a single unlabelled input as the first frame.
  if (modality === 'video' && references.length === 1 && !role) return true;
  if (role === 'first_frame' || role === 'last_frame') return true;
  return Object.entries(parameters).some(([key, value]) => {
    const field = key.replaceAll('_', '').toLowerCase();
    if (/mask|markup|crop|region|coordinates|boundingbox|bbox|controlimage|preservedimensions|inpaint|outpaint/.test(field)) return true;
    // Unknown structured inputs can contain geometry for a second asset.
    return value !== null && typeof value === 'object' && field !== 'output';
  });
}

// The private Node entry is optional in public installations. Keep the module
// load behind the SDK flag and the byte limit, with no shared request state.
export async function fitVelaReference(input: ReferenceUpload, limitBytes: number): Promise<Buffer> {
  if (input.bytes.length > OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES ||
      detectRasterImageMime(input.bytes) !== input.mimeType) return input.bytes;
  const { prepareNodeImage } = createRequire(import.meta.url)('@powerformer-internal/vela-sdk/node');
  try {
    const result = await prepareNodeImage({
      kind: 'image', bytes: input.bytes, mimeType: input.mimeType, limitBytes,
      preserveDimensions: input.preserveDimensions, attempt: 1,
    });
    if (result.mimeType === input.mimeType && result.bytes instanceof Uint8Array && result.bytes.length <= limitBytes) {
      const bytes = Buffer.from(result.bytes.buffer, result.bytes.byteOffset, result.bytes.byteLength);
      if (detectRasterImageMime(bytes) === input.mimeType) return bytes;
    }
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'asset_too_large')) throw error;
  }
  // A soft budget miss may still fit the gateway's hard upload limit.
  return input.bytes;
}
