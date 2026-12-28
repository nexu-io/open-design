import { ToolInputError } from '../../shared/tool-input-error.ts';
import { CloudError, isCloudError, type CloudErrorCode } from '../contracts/errors.ts';

function cloudCodeForStatus(status: number): CloudErrorCode {
  switch (status) {
    case 401: return 'UNAUTHORIZED';
    case 403: return 'FORBIDDEN';
    case 404: return 'NOT_FOUND';
    case 409: return 'REVISION_CONFLICT';
    case 423: return 'GAME_LOCKED';
    case 429: return 'RATE_LIMITED';
    default: return status >= 500 ? 'SERVICE_UNAVAILABLE' : 'INVALID_ARGUMENT';
  }
}

/** Maps a game tool failure (an Error with numeric `status` and optional `code`) to a tool error. */
export function pilotGameToolError(error: unknown): unknown {
  if (isCloudError(error) || error instanceof ToolInputError || !(error instanceof Error)) return error;
  const { status, code, applied } = error as Error & { status?: unknown; code?: unknown; applied?: unknown };
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status > 599) return error;
  // 503: the Shelf revision is not visible yet, or the game runtime is busy. Nothing ran; the call can be retried.
  const retryable = status === 503;
  return new CloudError(cloudCodeForStatus(status), error.message, {
    status,
    applied: typeof applied === 'boolean' ? applied : retryable || status < 500 ? false : 'unknown',
    details: {
      ...(typeof code === 'string' && code ? { legacyCode: code } : {}),
      ...(retryable ? { retryable: true } : {}),
    },
  });
}
