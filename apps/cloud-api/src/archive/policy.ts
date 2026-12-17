import { CloudError } from '../contracts/errors.js';
import type { ManifestFileEntry } from '../db/types.js';

export const ARCHIVE_QUOTAS = Object.freeze({
  maxFileBytes: 100 * 1024 * 1024,
  maxProjectBytes: 256 * 1024 * 1024,
  maxFilesCount: 2000,
});
export type ArchiveQuotas = { [K in keyof typeof ARCHIVE_QUOTAS]: number };

export function invalid(message: string): never {
  throw new CloudError('INVALID_ARGUMENT', message);
}

export function validateDigest(value: string) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/i.test(value)) invalid('Invalid SHA-256');
  return value.toLowerCase();
}

const sensitive = /^(?:\.env(?:[._].*|rc)?|\.git(?:-credentials)?|\.ssh|\.aws|\.azure|\.gcloud|\.kube|node_modules|\.DS_Store|.*\.(?:pem|key)|id_(?:rsa|ed25519|ecdsa|dsa).*|credentials\.json|\.npmrc|\.netrc)$/is;

export function validateArchivePath(path: string) {
  if (typeof path !== 'string' || /[\\\p{Cc}]/u.test(path) || /^[a-z]:\//i.test(path)) {
    invalid('Invalid archive path');
  }
  for (const part of path.split('/')) {
    if (!part.trim() || part === '.' || part === '..' || sensitive.test(part)) {
      invalid('Invalid or sensitive archive path');
    }
  }
}

export function validateContentType(value?: string) {
  if (value !== undefined && (typeof value !== 'string' || !/^[ -~]+$/.test(value))) {
    invalid('Invalid content type');
  }
}

export function checkFileSize(size: number, quotas: ArchiveQuotas) {
  if (size > quotas.maxFileBytes) throw new CloudError('PAYLOAD_TOO_LARGE', 'Archive file too large');
}

export function validateArchiveManifest(files: readonly ManifestFileEntry[], quotas: ArchiveQuotas = ARCHIVE_QUOTAS) {
  if (!Array.isArray(files) || !files.length) invalid('Expected archive files');
  if (files.length > quotas.maxFilesCount) throw new CloudError('QUOTA_EXCEEDED', 'Too many archive files');
  const paths = new Set<string>();
  let total = 0;
  return files.map((file: ManifestFileEntry): ManifestFileEntry => {
    if (!file || typeof file !== 'object') invalid('Invalid archive file');
    const { path, blobSha256, sizeBytes, contentType } = file;
    validateArchivePath(path);
    if (paths.has(path)) invalid('Duplicate archive path');
    paths.add(path);
    validateContentType(contentType);
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) invalid('Invalid archive file size');
    checkFileSize(sizeBytes, quotas);
    total += sizeBytes;
    if (total > quotas.maxProjectBytes) throw new CloudError('PAYLOAD_TOO_LARGE', 'Archive too large');
    // Only forward CAS references, even if a client supplied extra inline fields.
    return { path, blobSha256: validateDigest(blobSha256), sizeBytes, ...(contentType && { contentType }) };
  });
}
