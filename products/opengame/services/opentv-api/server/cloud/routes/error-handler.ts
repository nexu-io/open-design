import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { sanitizeSafeText } from '../../../../../packages/opentv-contracts/text-sanitize.ts';
import { TransientAmrError } from '../auth/amr.ts';
import type { CloudEnv } from '../auth/session.ts';

const TRANSIENT_NODE_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

// PostgreSQL Class 08 (Connection Exception), 53300 (too_many_connections),
// and 57P01/57P02/57P03 (admin_shutdown / crash_shutdown / cannot_connect_now).
const TRANSIENT_PG_ERROR_CODES = new Set([
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '53300',
  '57P01',
  '57P02',
  '57P03',
]);

function isTransientUnavailableError(error: unknown): boolean {
  if (error instanceof TransientAmrError) return true;
  if (!error || typeof error !== 'object') return false;
  const rec = error as { code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
  if (typeof rec.code === 'string') {
    if (TRANSIENT_NODE_ERROR_CODES.has(rec.code) || TRANSIENT_PG_ERROR_CODES.has(rec.code)) {
      return true;
    }
  }
  if (rec.name === 'AbortError' || rec.name === 'TimeoutError') return true;
  if (typeof rec.message === 'string' && /redis not ready|connection terminated|connect ECONNREFUSED|timeout exceeded/i.test(rec.message)) {
    return true;
  }
  if (rec.cause && rec.cause !== error) return isTransientUnavailableError(rec.cause);
  return false;
}

export interface ClassifiedCloudError {
  status: ContentfulStatusCode;
  body: { error: string; code?: string };
  logLevel: 'warn' | 'error';
  includeStack: boolean;
}

/**
 * Classify uncaught route errors into accurate HTTP status codes instead of
 * swallowing every bug or bad request into an opaque 503 (OPEND-8431).
 */
export function classifyCloudRouteError(error: unknown): ClassifiedCloudError {
  if (error instanceof HTTPException) {
    const status = (error.status >= 400 && error.status <= 599 ? error.status : 500) as ContentfulStatusCode;
    return {
      status,
      body: { error: status >= 500 ? 'Internal server error' : sanitizeSafeText(error.message || 'Request failed') },
      logLevel: status >= 500 ? 'error' : 'warn',
      includeStack: status >= 500,
    };
  }
  if (error instanceof SyntaxError) {
    return {
      status: 400,
      body: { error: 'invalid_request', code: 'INVALID_JSON' },
      logLevel: 'warn',
      includeStack: false,
    };
  }
  if (error && typeof error === 'object' && (error as { name?: unknown }).name === 'ZodError') {
    return {
      status: 400,
      body: { error: 'invalid_request', code: 'VALIDATION_ERROR' },
      logLevel: 'warn',
      includeStack: false,
    };
  }
  if (isTransientUnavailableError(error)) {
    return {
      status: 503,
      body: { error: 'Service unavailable', code: 'SERVICE_UNAVAILABLE' },
      logLevel: 'error',
      includeStack: true,
    };
  }
  return {
    status: 500,
    body: { error: 'Internal server error', code: 'INTERNAL_ERROR' },
    logLevel: 'error',
    includeStack: true,
  };
}

export function handleCloudRouteError(
  error: unknown,
  c: Context<CloudEnv>,
  logger: Pick<Console, 'error' | 'warn'> = console,
): Response {
  const classified = classifyCloudRouteError(error);
  const actor = (() => {
    try {
      return c.get('actor');
    } catch {
      return undefined;
    }
  })();
  const errObj = error instanceof Error ? error : undefined;
  const errCode = error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : undefined;
  const requestId = c.req.header('x-request-id') ?? c.req.header('traceparent') ?? undefined;
  const record = {
    method: c.req.method,
    path: c.req.path,
    status: classified.status,
    ...(requestId ? { requestId: sanitizeSafeText(requestId).slice(0, 128) } : {}),
    ...(actor?.workspaceId ? { workspaceId: actor.workspaceId } : {}),
    errorName: errObj?.name ?? typeof error,
    ...(errCode ? { errorCode: errCode } : {}),
    errorMessage: sanitizeSafeText(errObj?.message ?? String(error)).slice(0, 500),
    ...(classified.includeStack && errObj?.stack
      ? { stack: sanitizeSafeText(errObj.stack).slice(0, 1500) }
      : {}),
  };

  if (classified.logLevel === 'error') {
    logger.error('[opentv-cloud-error]', JSON.stringify(record));
  } else {
    logger.warn('[opentv-cloud-error]', JSON.stringify(record));
  }

  if (error instanceof HTTPException && error.res) {
    return error.getResponse();
  }
  return c.json(classified.body, classified.status);
}
