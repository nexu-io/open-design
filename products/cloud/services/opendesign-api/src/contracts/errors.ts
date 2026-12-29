const statuses = {
  INVALID_ARGUMENT: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  WORKSPACE_FORBIDDEN: 403,
  INSUFFICIENT_SCOPE: 403,
  PREVIEW_ORIGIN_ISOLATED: 403,
  NOT_FOUND: 404,
  PROJECT_NOT_FOUND: 404,
  VERSION_NOT_FOUND: 404,
  PUBLICATION_NOT_FOUND: 404,
  CONFLICT: 409,
  REVISION_CONFLICT: 409,
  REVISION_GC_PURGED: 410,
  PUBLICATION_STOPPED: 410,
  PAYLOAD_TOO_LARGE: 413,
  PROJECT_BUSY: 423,
  QUOTA_EXCEEDED: 429,
  AUTH_UNAVAILABLE: 503,
  SERVICE_UNAVAILABLE: 503,
  SHELF_UNAVAILABLE: 503,
} as const;

export type CloudErrorCode = keyof typeof statuses;

export class CloudError extends Error {
  readonly status: number;
  readonly retryable: boolean;
  readonly applied: boolean;
  readonly details?: Record<string, unknown>;

  constructor(readonly code: CloudErrorCode, message: string, options: {
    status?: number;
    retryable?: boolean;
    applied?: boolean;
    details?: Record<string, unknown>;
  } = {}) {
    super(message);
    this.name = 'CloudError';
    this.status = options.status ?? statuses[code];
    this.retryable = options.retryable ?? [423, 429, 503].includes(this.status);
    this.applied = options.applied ?? false;
    if (options.details) this.details = options.details;
  }

  toJSON() {
    const { code, message, retryable, applied, details } = this;
    return { error: { code, message, retryable, applied, ...(details && { details }) } };
  }
}
