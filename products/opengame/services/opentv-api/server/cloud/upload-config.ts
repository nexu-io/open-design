export const DEFAULT_UPLOAD_PART_BYTES = 10 * 1024 * 1024;
export const MIN_UPLOAD_PART_BYTES = 5 * 1024 * 1024;
export const MAX_UPLOAD_PART_BYTES = 512 * 1024 * 1024;
export const MAX_UPLOAD_FILE_BYTES = 500 * 1024 * 1024;
export const MAX_UPLOAD_PARTS = Math.ceil(MAX_UPLOAD_FILE_BYTES / MIN_UPLOAD_PART_BYTES);

export function validateUploadPartBytes(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_UPLOAD_PART_BYTES) {
    throw new Error('Invalid UPLOAD_PART_BYTES');
  }
  if (value < MIN_UPLOAD_PART_BYTES) {
    throw new Error('S3 parts must be at least 5 MiB');
  }
  return value;
}

export function parseUploadPartBytes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.OPENTV_UPLOAD_PART_BYTES;
  if (raw === undefined || raw.trim() === '') return DEFAULT_UPLOAD_PART_BYTES;
  return validateUploadPartBytes(Number(raw));
}
