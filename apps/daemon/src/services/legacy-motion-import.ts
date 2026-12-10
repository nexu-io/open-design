import { createHash } from 'node:crypto';

export const LEGACY_MOTION_MAX_BYTES = 500_000_000;

export interface MotionImportTarget {
  accountId: string;
  workspaceId: string;
}

/** A caller-selected read-only ZIP. Reader must enforce the limit, never silently truncate. */
export interface SelectedMotionArchive {
  name: string;
  size: number;
  /** Digest of the bytes presented to the user at confirmation. */
  sha256: string;
  read(maxBytes: number, signal: AbortSignal): Promise<Uint8Array>;
}

export type MotionImportChoice =
  | { destination: 'local' }
  | { destination: 'cloud'; confirmed: true; target: MotionImportTarget; archive: SelectedMotionArchive; retryRequestId?: string };

const REJECTION_REASONS = ['unauthorized', 'incompatible', 'limit', 'source-unavailable', 'invalid-selection'] as const;
export type MotionImportRejection = typeof REJECTION_REASONS[number];

export interface MotionImportRequest {
  requestId: string;
  target: MotionImportTarget;
  zipBytes: Uint8Array;
  sha256: string;
}

export type MotionImportReceipt = { requestId: string; target: MotionImportTarget } & (
  | { status: 'imported'; projectId: string }
  | { status: 'rejected'; reason: MotionImportRejection }
  | { status: 'cancelled' }
  | { status: 'unknown' }
);

/**
 * Requires an authoritative single-project import service. It must authenticate
 * every call (including replay), bind credentials to the selected account and
 * workspace before sending the body, validate the
 * expanded archive before mutation, and atomically deduplicate project creation.
 * A cancelled receipt must establish no commit and no pending attempt that
 * could still commit without an explicit retry.
 * Rejected means this call was denied, not that an earlier call never committed.
 * No production or generic archive endpoint is wired up by this module.
 */
export interface MotionImportTransport {
  importSingle(request: MotionImportRequest, signal: AbortSignal): Promise<MotionImportReceipt>;
}

/** Rejection concerns this attempt only; it does not settle a previous unknown. */
export type MotionImportResult =
  | { status: 'kept-local' | 'cancelled' }
  | { status: 'rejected'; reason: MotionImportRejection }
  | { status: 'unknown'; requestId: string }
  | { status: 'imported'; requestId: string; projectId: string };

function digest(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** No directory discovery, original-file writes, script evaluation or implicit upload. */
export async function importLegacyMotion(
  choice: MotionImportChoice,
  transport: MotionImportTransport,
  signal: AbortSignal,
): Promise<MotionImportResult> {
  if (choice.destination === 'local') return { status: 'kept-local' };
  if (choice.destination !== 'cloud' || choice.confirmed !== true) {
    return { status: 'rejected', reason: 'invalid-selection' };
  }
  const { archive, retryRequestId } = choice;
  const target = { ...choice.target };
  if (typeof target.accountId !== 'string' || !target.accountId || target.accountId !== target.accountId.trim() ||
      typeof target.workspaceId !== 'string' || !target.workspaceId || target.workspaceId !== target.workspaceId.trim() ||
      !archive || typeof archive.name !== 'string' ||
      typeof archive.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(archive.sha256) ||
      !Number.isSafeInteger(archive.size) || archive.size <= 0) {
    return { status: 'rejected', reason: 'invalid-selection' };
  }
  if (!/\.zip$/i.test(archive.name)) return { status: 'rejected', reason: 'incompatible' };
  if (archive.size > LEGACY_MOTION_MAX_BYTES) return { status: 'rejected', reason: 'limit' };
  const { size: expectedSize, sha256: expectedSha } = archive;
  // Same content, account and workspace replay the same project even after restart.
  // A different selection is a different import; filename is not part of identity.
  const requestId = 'od-motion-' + digest(JSON.stringify([target.accountId, target.workspaceId, expectedSha]));
  if (retryRequestId !== undefined && retryRequestId !== requestId) {
    return { status: 'rejected', reason: 'invalid-selection' };
  }
  // Cancelling a retry locally cannot settle the previous unknown attempt.
  const stopped: MotionImportResult = retryRequestId === undefined
    ? { status: 'cancelled' } : { status: 'unknown', requestId };
  if (signal.aborted) return stopped;

  let selected: Uint8Array;
  try {
    selected = await archive.read(Math.min(expectedSize + 1, LEGACY_MOTION_MAX_BYTES), signal);
  } catch {
    return signal.aborted ? stopped : { status: 'rejected', reason: 'source-unavailable' };
  }
  if (signal.aborted) return stopped;
  if (selected.byteLength > LEGACY_MOTION_MAX_BYTES) return { status: 'rejected', reason: 'limit' };
  if (selected.byteLength !== expectedSize) return { status: 'rejected', reason: 'source-unavailable' };
  // An immutable snapshot of the selected bytes for this attempt, not an extraction.
  const zipBytes = new Uint8Array(selected);
  if (zipBytes[0] !== 0x50 || zipBytes[1] !== 0x4b || zipBytes[2] !== 3 || zipBytes[3] !== 4) {
    return { status: 'rejected', reason: 'incompatible' };
  }
  const sha256 = digest(zipBytes);
  if (sha256 !== expectedSha) return { status: 'rejected', reason: 'source-unavailable' };
  if (signal.aborted) return stopped;
  const unknown: MotionImportResult = { status: 'unknown', requestId };
  try {
    const receipt = await transport.importSingle({ requestId, target: { ...target }, zipBytes, sha256 }, signal);
    if (receipt.requestId !== requestId || receipt.target.accountId !== target.accountId ||
        receipt.target.workspaceId !== target.workspaceId) return unknown;
    switch (receipt.status) {
      case 'imported':
        return typeof receipt.projectId === 'string' && receipt.projectId.trim()
          ? { status: 'imported', requestId, projectId: receipt.projectId } : unknown;
      case 'cancelled': return { status: 'cancelled' };
      case 'rejected':
        return REJECTION_REASONS.includes(receipt.reason) ? { status: 'rejected', reason: receipt.reason } : unknown;
      default: return unknown;
    }
  } catch {
    // An aborted connection or lost response does not prove the server rolled back.
    return unknown;
  }
}
