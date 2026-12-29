// Dependency-free so the local runtime can ship it; `amr-pilot-auth.ts` re-exports it.
export type AmrPilotAuthOperation = 'resolve-identity' | 'issue-grant' | 'renew-grant' | 'revoke-grant';
type AmrPilotAuthFailure = 'request_failed' | 'unexpected_status' | 'invalid_response';

export class AmrPilotAuthError extends Error {
  readonly operation: AmrPilotAuthOperation;
  readonly code: AmrPilotAuthFailure;
  readonly status?: number;

  constructor(operation: AmrPilotAuthOperation, code: AmrPilotAuthFailure, status?: number) {
    super(`AMR Pilot authorization: ${operation} failed (${code}${status === undefined ? '' : `, HTTP ${status}`})`);
    this.name = 'AmrPilotAuthError';
    this.operation = operation;
    this.code = code;
    this.status = status;
  }

  /** True when AMR explicitly rejected the request with a 4xx status. */
  get rejected(): boolean {
    return this.code === 'unexpected_status' && this.status !== undefined && this.status >= 400 && this.status < 500;
  }

  /** True when the failure is transient (network/timeout, 5xx, or invalid response) and may succeed on retry. */
  get retryable(): boolean {
    return !this.rejected;
  }
}
