/**
 * HTTP API prefixes (OPEND-5964).
 *
 * New code uses the platform-neutral `/cloud-api` prefix. API groups move to it one at a time; the
 * remaining groups keep `/motion-api`. Both servers accept either prefix for every route, so links stored
 * with the old prefix keep working.
 */
export const CLOUD_API_PREFIX = '/cloud-api';
export const LEGACY_API_PREFIX = '/motion-api';

/** API groups Studio already calls under `CLOUD_API_PREFIX`. */
export const CLOUD_API_GROUPS = ['agent-runtimes', 'settings/agents', 'super-agent', 'games'] as const;

/** Builds the URL for an API path given without a prefix, e.g. `agent-runtimes` or `projects/1`. */
export function apiUrl(path: string): string {
  const relative = path.replace(/^\/+/, '');
  const migrated = CLOUD_API_GROUPS.some(group =>
    relative === group || relative.startsWith(`${group}/`) || relative.startsWith(`${group}?`));
  return `${migrated ? CLOUD_API_PREFIX : LEGACY_API_PREFIX}/${relative}`;
}

/** Returns the path after either API prefix (`/motion-api/x` and `/cloud-api/x` both give `/x`), or null. */
export function apiRelativePath(pathname: string): string | null {
  for (const prefix of [CLOUD_API_PREFIX, LEGACY_API_PREFIX]) {
    if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length);
  }
  return null;
}

/** Resolve the browser account on the configured AMR origin, outside Studio's API groups. */
export function amrAccountResolveUrl(origin: string): string {
  return new URL('api/auth/account/resolve', origin).href;
}
