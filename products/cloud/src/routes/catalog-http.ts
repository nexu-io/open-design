import { createHash } from 'node:crypto';
import { CloudError } from '../contracts/errors.ts';
import { matchesIfNoneMatch } from '../entrypoints/api-static-helpers.ts';

export { matchesIfNoneMatch };
export const CATALOG_LIST_CACHE_CONTROL = 'public, max-age=60, s-maxage=300, stale-while-revalidate=600';
export const CATALOG_PUBLIC_VARY = 'Origin';

export function normalizeBasePath(raw?: string): string {
  if (!raw || raw === '/') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function parseOptionalInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new CloudError('INVALID_ARGUMENT', `Query parameter '${name}' must be an integer`, {
      status: 400,
      applied: false,
    });
  }
  return parsed;
}

export function buildPublicJsonResponse(payload: unknown, ifNoneMatch?: string | null): Response {
  const body = JSON.stringify(payload);
  const etag = `"sha256:${createHash('sha256').update(body, 'utf8').digest('hex')}"`;
  if (matchesIfNoneMatch(ifNoneMatch, etag)) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': CATALOG_LIST_CACHE_CONTROL,
        Vary: CATALOG_PUBLIC_VARY,
      },
    });
  }
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ETag: etag,
      'Cache-Control': CATALOG_LIST_CACHE_CONTROL,
      Vary: CATALOG_PUBLIC_VARY,
    },
  });
}
