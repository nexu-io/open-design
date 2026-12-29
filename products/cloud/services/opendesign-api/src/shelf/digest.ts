import { CloudError } from '../contracts/errors.js';
import type { ManifestFileEntry } from '../db/types.js';

// Legacy version manifests stored Shelf ETags in place of CAS keys. Only
// unwrap complete tags. Never strip arbitrary punctuation from an invalid key.
export function parseShelfDigest(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const opaque = /^(?:W\/)?"([^"]+)"$/.exec(value)?.[1] ?? value;
  return /^(?:sha256:)?([a-f0-9]{64})$/i.exec(opaque)?.[1]?.toLowerCase();
}

export function manifestDigest(value: unknown): string {
  const digest = parseShelfDigest(value);
  if (!digest) throw new CloudError('INVALID_ARGUMENT', 'Invalid manifest SHA-256');
  return digest;
}

export function normalizeManifestDigests(files: readonly ManifestFileEntry[]): ManifestFileEntry[] {
  if (!Array.isArray(files)) throw new CloudError('INVALID_ARGUMENT', 'Invalid file manifest');
  return files.map(file => ({ ...file, blobSha256: manifestDigest(file?.blobSha256) }));
}
