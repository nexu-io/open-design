import type { VisualReviewGuidance } from './visual-verification.ts';

export class GameError extends Error {
  status: number;
  code?: string;
  applied?: boolean;
  visualVerification?: 'degraded';
  visualVerificationReason?: string;
  visualReview?: VisualReviewGuidance;
  constructor(message: string, status = 400, code?: string, applied?: boolean) {
    super(message);
    this.status = status;
    if (code) this.code = code;
    if (applied !== undefined) this.applied = applied;
  }
}

const SAFE_CLIENT_HTTP_ERROR = Symbol('game.safeClientHttpError');

type TaggedSafeClientHttpError = Error & {
  status: number;
  [SAFE_CLIENT_HTTP_ERROR]: number;
};

/**
 * Tags an intentional 4xx client validation error whose message is safe to echo
 * from HTTP handlers such as `gameHttp`.
 * Untagged downstream errors that merely carry a numeric `.status` (for example
 * SDK, storage, or upstream 4xx failures) are never echoed by `classifyUnexpectedGameHttpError`.
 */
export function markSafeClientHttpError<T extends Error>(error: T, status: number): T & { status: number } {
  if (!Number.isInteger(status) || status < 400 || status >= 500) {
    throw new RangeError(`Safe client HTTP error status must be an integer in 400..499 (got ${status})`);
  }
  const tagged = Object.assign(error, { status }) as T & TaggedSafeClientHttpError;
  Object.defineProperty(tagged, SAFE_CLIENT_HTTP_ERROR, {
    value: status,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return tagged;
}

export function getSafeClientHttpErrorStatus(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  const status = (error as Partial<TaggedSafeClientHttpError>)[SAFE_CLIENT_HTTP_ERROR];
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 500
    ? status
    : undefined;
}
