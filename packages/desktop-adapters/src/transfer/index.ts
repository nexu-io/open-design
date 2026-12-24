import { readPinnedHandleBytes, type ScopedHandleRecord } from "../os-security/handle-guard.js";
import { fireAndLog } from "../redaction/redact.js";

/**
 * Band 2 (transfer): Allowed to import Band 0 + Band 1 ONLY (no sibling Band 2 imports).
 */
export interface TransferPlan {
  readonly uploadId: string;
  readonly storageOrigin: string;
  readonly handleId: string;
  readonly byteLength: number;
}

export function preparePinnedTransfer(
  handle: ScopedHandleRecord,
  allowedStorageOrigins: readonly string[],
  storageOrigin: string,
  uploadId: string,
  nowMs: number,
): TransferPlan {
  if (!allowedStorageOrigins.includes(storageOrigin)) {
    throw new Error(`Storage origin not pinned in DistributionManifest: ${storageOrigin}`);
  }
  const bytes = readPinnedHandleBytes(handle, nowMs);
  return {
    uploadId,
    storageOrigin,
    handleId: handle.handleId,
    byteLength: bytes.byteLength,
  };
}

export { fireAndLog };
