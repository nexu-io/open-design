import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { isCloudError } from '../contracts/errors.ts';

export function apiErrorResponse(error: unknown, c: Context): Response | undefined {
  if (isCloudError(error)) {
    if (error.code === 'EXPORT_FAILURE_COOLDOWN') {
      c.header('Retry-After', String(error.details?.retryAfterSeconds));
    }
    return c.json(error.toJSON(), error.status as ContentfulStatusCode);
  }
  if (error instanceof HTTPException && error.status >= 400 && error.status < 500) {
    // Keep protocol headers, but discard metadata for the body we replace.
    error.res?.headers.forEach((value, name) => {
      if (['content-type', 'content-length', 'content-encoding', 'transfer-encoding', 'etag', 'digest'].includes(name)) return;
      c.header(name, value, { append: name === 'set-cookie' });
    });
    return c.json({
      code: 'INVALID_ARGUMENT',
      error: error.status === 413 ? 'Payload too large' : 'Invalid request',
    }, error.status);
  }
}
