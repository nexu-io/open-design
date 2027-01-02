import { MAX_ASSET_BYTES } from '../../../shared/asset-limits';

export type AssetUploadReason = 'size' | 'unreadable' | 'unsupported';

export function libraryUploadRejection(file: File): AssetUploadReason | undefined {
  if (file.size > MAX_ASSET_BYTES) return 'size';
  if (!file.size) return 'unreadable';
  if (file.type === 'image/svg+xml' || /\.svgz?$/i.test(file.name)) return 'unsupported';
}

/** Only explicit pre-commit refusals establish that an upload was not saved. */
export class AssetUploadError extends Error {
  constructor(public readonly outcome: 'rejected' | 'unknown', public readonly reason?: AssetUploadReason) {
    super(outcome === 'unknown' ? 'Upload result could not be confirmed.' : 'File was not uploaded.');
  }
}

// A failed confirm request can race a successful commit. Recognize only known
// media validation errors replayed from a failed ticket by confirmUploadTicket.
const mediaTicketFailures = new Map<string, AssetUploadReason>([
  ['Unsupported media format or dimensions', 'unsupported'],
  ['Unsupported media type (no video or audio streams)', 'unsupported'],
  ['Library assets must be image, video, or audio media', 'unsupported'],
  ['File is not readable image, video, or audio media', 'unreadable'],
  ['Media file failed decode validation', 'unreadable'],
]);

export function uploadPollError(status: number, data: { error?: string; applied?: boolean }) {
  const reason = status === 400 && data.applied === false && data.error
    ? mediaTicketFailures.get(data.error) : undefined;
  return reason ? new AssetUploadError('rejected', reason) : new AssetUploadError('unknown');
}

export function uploadResponseError(status: number, data?: { error?: unknown; applied?: unknown }) {
  const message = typeof data?.error === 'string' ? data.error : '';
  const reason = status === 400 ? mediaTicketFailures.get(message) : undefined;
  if (reason) return new AssetUploadError('rejected', reason);
  if (status === 413 || message === 'Asset exceeds 500 MB' || message.startsWith('Asset must be a file of at most ')) return new AssetUploadError('rejected', 'size');
  if (message.startsWith('This file is not readable')
    || message.startsWith('File is not readable')
    || message === 'The media file could not be decoded'
    || message === 'Media file failed decode validation') return new AssetUploadError('rejected', 'unreadable');
  if (message === 'Unsupported media type'
    || message.startsWith('Unsupported media type (')
    || message === 'Unsupported media format or dimensions'
    || message === 'Generated media type does not match the request') return new AssetUploadError('rejected', 'unsupported');
  // These are validation failures before the library commits a version. Other
  // server errors can occur after writing, including response/cleanup failures.
  const refused = data?.applied === false || [
    'Asset must be a file of at most 500 MB',
    'A filename and stable requestId are required',
    'Asset name must contain 1–200 characters',
    'Restore this asset before adding a version',
    'Asset versions must have the same media type',
    'ASSET_NOT_FOUND', 'ASSET_VERSION_UNAVAILABLE', 'REQUEST_ID_CONFLICT',
  ].includes(String(data?.error));
  return new AssetUploadError(refused ? 'rejected' : 'unknown');
}
