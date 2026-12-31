import { ProviderError } from '../../gateway/network.ts';
import { UnrecoverableError } from 'bullmq';
import { type CloudError, isCloudError } from '../contracts/errors.ts';
import { GatewayError, normalizeGatewayErrorCode } from '../services/model-gateway.ts';
import { isSharpInputError } from './sharp-input-error.ts';

/** BullMQ stops on this error. Keep the original exception for the worker's structured failure log. */
export class TerminalMediaJobError extends UnrecoverableError {
  readonly rejected: boolean;
  readonly code?: string;
  readonly status?: number;

  constructor(message: string, cause: unknown, rejected: boolean, code?: string) {
    super(message);
    this.name = 'UnrecoverableError';
    this.cause = cause;
    this.rejected = rejected;
    this.code = code;
    if (isCloudError(cause) || cause instanceof GatewayError) {
      this.code = cause.code;
      this.status = cause.status;
    } else if (cause instanceof Error && 'code' in cause && typeof cause.code === 'string') {
      this.code = cause.code;
    }
  }
}

export function isLibraryLimit(error: unknown): error is (CloudError | GatewayError) & { status: 413 } {
  if (!isCloudError(error) && !(error instanceof GatewayError)) return false;
  if (error.status !== 413 || error.retryable || (error instanceof GatewayError && error.outcomeUnknown)) return false;
  const code = error.code.toUpperCase();
  return code === 'LIBRARY_STORAGE_LIMIT' || code === 'LIBRARY_QUOTA_EXCEEDED';
}

// A status-only 402 gets the same default message as an explicit refusal.
function isBillingRefusal(error: unknown): error is GatewayError {
  return error instanceof GatewayError && error.status === 402
    && (error.code === 'insufficient_balance' || error.code === 'billing_past_due')
    && normalizeGatewayErrorCode(error.upstreamCode ?? '') === error.code
    && !error.retryable && !error.outcomeUnknown;
}

export function isInvalidMedia(error: unknown): error is CloudError {
  return isCloudError(error) && error.code === 'INVALID_ARGUMENT' && error.status === 400 && !error.retryable;
}

// Only call at the input decoder boundary. Sharp reports malformed headers without an error code.
export function rejectInvalidMedia(error: unknown): never {
  if (isInvalidMedia(error)) {
    throw new TerminalMediaJobError(error.message, error, true);
  }
  if (isSharpInputError(error)) {
    throw new TerminalMediaJobError(error.message, error, true, 'INVALID_ARGUMENT');
  }
  throw error;
}

export function generationFailureCode(error: unknown): string {
  if (isCloudError(error)) return error.code;
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(code) ? code : 'MEDIA_GENERATE_FAILED';
}

export function generationFailureDetails(error: unknown) {
  const rawUpstreamCode = error instanceof GatewayError
    ? error.upstreamCode
    : error instanceof ProviderError
      ? error.upstreamCode ?? (typeof error.status === 'number' ? `http_${error.status}` : undefined)
      : undefined;
  return {
    errorCode: generationFailureCode(error),
    errorMessage: error instanceof Error ? error.message : 'Media generation failed',
    rawUpstreamCode,
    ...(error instanceof GatewayError && error.preflight ? { resultJson: { preflight: error.preflight } } : {}),
  };
}

export function persistedGenerationRejection(error: unknown, submitRefused: boolean): TerminalMediaJobError | undefined {
  if (isLibraryLimit(error) || (submitRefused && (isBillingRefusal(error) || (error instanceof GatewayError && error.preflight)))) {
    return new TerminalMediaJobError(error.message, error, true);
  }
  return undefined;
}

export function isPermanentArchiveFailure(error: unknown): boolean {
  return isCloudError(error) && !error.retryable && (
    isLibraryLimit(error) ||
    (error.code === 'ASSET_TOO_LARGE' && error.status === 413) ||
    ((error.code === 'EXPORT_NOT_FOUND' || error.code === 'NOT_FOUND') && error.status === 404)
  );
}
