import { smallUploadLimit } from '@shared/cloud-contracts';
import { isCloud } from '@/api/cloud';

const HASH_MAX_BYTES = 150 * 1024 * 1024;
export async function sha256Hex(file: File): Promise<string | null> {
  if ((isCloud() && file.size >= smallUploadLimit) || file.size > HASH_MAX_BYTES || !globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
