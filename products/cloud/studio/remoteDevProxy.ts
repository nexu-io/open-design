// Helpers for running the local Studio Vite dev server against a remote cloud/test backend.
// Dev-only: never imported by production builds (`studio/vite.config.ts`) or cloud runtime (`src/entrypoints/api.ts`).

const ALLOWED_META_NAMES = new Set([
  'openmotion-runtime',
  'openmotion-auth',
  'cloud-features',
  'openmotion-preview-origin',
]);

const ALLOWED_DATA_SCRIPT_RE =
  /^<script type="application\/json" id="(?:__OM_SOURCE_PRODUCT__|__OM_IP_COUNTRY__|__OPENMOTION_OBSERVABILITY__)">[^<]+<\/script>$/;
// Older backends still supply window assignments.
const ALLOWED_WINDOW_SCRIPT_RE =
  /^<script>window\.(?:__OM_SOURCE_PRODUCT__|__OM_IP_COUNTRY__|__OPENMOTION_OBSERVABILITY__)=[^<]+<\/script>$/i;

export const DEFAULT_CLOUD_SHELL_TAGS: readonly string[] = [
  '<meta name="openmotion-runtime" content="cloud-diskless" data-editor-open="1" data-file-source="query">',
  '<meta name="openmotion-auth" content="guest" data-one-tap="0" data-embedded-auth="0">',
  '<meta name="cloud-features" content="gameStudio,designStudio">',
];

/**
 * Vite dev proxy path regexes routed to local `opendesign-api` (`APP_DEV_OPENDESIGN_API_ORIGIN`).
 * Covers both canonical `/api/design/*` routes and legacy workspace archive routes.
 */
export const OPENDESIGN_API_PROXY_PATTERNS: readonly string[] = [
  '^/api/design/',
  '^/api/workspaces/[^/]+/archives/',
];

export function buildOpenDesignApiProxyEntries<T>(designApiProxy: T | undefined): Record<string, T> {
  if (!designApiProxy) return {};
  return Object.fromEntries(OPENDESIGN_API_PROXY_PATTERNS.map(pattern => [pattern, designApiProxy]));
}

/** Validate and normalize a remote cloud origin (HTTP or HTTPS, no credentials, path, query, or hash). */
export function parseRemoteOrigin(raw: string): URL {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Remote Studio backend origin is empty.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid remote Studio backend URL: "${raw}"`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Remote Studio backend must use http: or https:, got "${parsed.protocol}"`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Remote Studio backend URL must not embed credentials.');
  }
  if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) {
    throw new Error('Remote Studio backend must be an origin only (e.g. https://staging.example.com).');
  }
  return parsed;
}

/**
 * Extract only the allow-listed cloud shell `<meta>` and window boot-flag `<script>` tags
 * injected by `src/entrypoints/api.ts` so local Vite renders the exact cloud UI variant.
 */
export function extractCloudShellTags(remoteHtml: string): string[] {
  const head = remoteHtml.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? remoteHtml;
  const tags: string[] = [];
  const seen = new Set<string>();

  const metaMatches = head.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metaMatches) {
    const nameMatch = tag.match(/\bname\s*=\s*["']([^"']+)["']/i);
    if (!nameMatch) continue;
    const name = nameMatch[1].toLowerCase();
    if (!ALLOWED_META_NAMES.has(name)) continue;
    if (!seen.has(name)) {
      seen.add(name);
      tags.push(tag);
    }
  }

  const scriptMatches = head.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) ?? [];
  for (const tag of scriptMatches) {
    const compact = tag.trim();
    if ((ALLOWED_DATA_SCRIPT_RE.test(compact) || ALLOWED_WINDOW_SCRIPT_RE.test(compact)) && !seen.has(compact)) {
      seen.add(compact);
      tags.push(compact);
    }
  }

  return tags;
}

/** True when a raw `Cookie` header carries a cloud browser session cookie (`om_session` or `om_sso_session*`). */
export function hasCloudSessionCookie(cookieHeader: string | undefined): boolean {
  if (!cookieHeader) return false;
  return /(?:^|;\s*)(?:om_session|om_sso_session(?:_[a-f0-9]{32})?)=[^;\s]+/i.test(cookieHeader);
}

export function expiredDevSessionCookies(cookieHeader = ''): string[] {
  const names = new Set(['om_session', 'om_oidc_intent']);
  for (const part of cookieHeader.split(';')) {
    const name = part.split('=', 1)[0]!.trim();
    if (/^om_sso_session(?:_[a-f0-9]{32})?$/.test(name)) names.add(name);
  }
  return [...names].map(name => `${name}=; Path=/; Max-Age=0`);
}

/** Verify provenance against this listener before forwarding a credentialed request. */
export function isLocalStudioRequest(
  headers: { host?: string; origin?: string; referer?: string; 'sec-fetch-site'?: string | string[] },
  port: number | undefined,
): boolean {
  if (!port || !['127.0.0.1', 'localhost', '[::1]'].some(host =>
    headers.host === (port === 80 ? host : `${host}:${port}`))) return false;
  const local = `http://${headers.host}`;
  const site = headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
  if (headers.origin !== undefined && headers.origin !== local) return false;
  if (headers.referer !== undefined && URL.parse(headers.referer)?.origin !== local) return false;
  return Boolean(headers.origin || headers.referer || site === 'same-origin' || site === 'none');
}

/** Adjust the `<meta name="openmotion-auth">` hint when local proxy auth is active. */
export function applyRemoteAuthState(tags: readonly string[], hasAuth: boolean): string[] {
  if (!hasAuth) return [...tags];
  return tags.map(tag => {
    if (!/\bname\s*=\s*["']openmotion-auth["']/i.test(tag)) return tag;
    return tag.replace(/\bcontent\s*=\s*["'][^"']*["']/i, 'content="session"');
  });
}

/** The remote preview host rejects a local parent. Tell Studio that this origin belongs to another Studio. */
export function markRemotePreviewOrigin(tags: readonly string[]): string[] {
  return tags.map(tag => /^<meta\b[^>]*\bname\s*=\s*["']openmotion-preview-origin["']/i.test(tag)
    ? tag.replace(/^<meta\b/i, '<meta data-remote-dev') : tag);
}

/**
 * Rewrite upstream `Set-Cookie` headers so cookies issued by an HTTPS remote environment
 * are accepted and persisted by the browser on `http://127.0.0.1:<port>`.
 */
export function rewriteSetCookieForLocalhost(
  setCookieHeader: string | readonly string[] | undefined,
): string[] | undefined {
  if (!setCookieHeader) return undefined;
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return list.map(raw =>
    raw
      .replace(/;\s*Domain=[^;]*/gi, '')
      .replace(/;\s*Secure(?=\s*;|\s*$)/gi, '')
      .replace(/;\s*SameSite=None(?=\s*;|\s*$)/gi, '; SameSite=Lax'),
  );
}

/**
 * Normalize a user-supplied cookie value (either raw `om_session` token value or `name=value; ...`)
 * and merge it on top of incoming browser cookies without discarding browser-only preferences.
 */
export function normalizeExtraCookie(raw: string | undefined): string | undefined {
  const unquote = (s: string) => s.replace(/^(["'])(.*)\1$/, '$2').trim();
  const value = unquote(unquote(raw?.trim() ?? '').replace(/^cookie:\s*/i, ''));
  if (!value) return undefined;
  if (/[\r\n]/.test(value)) throw new Error('Expected one Cookie header');
  return value.includes('=') ? value : `om_session=${value}`;
}

export function mergeCookieHeader(
  browserCookie: string | undefined,
  extraCookie: string | undefined,
): string | undefined {
  const normalizedExtra = normalizeExtraCookie(extraCookie);
  if (!browserCookie?.trim()) return normalizedExtra;
  if (!normalizedExtra) return browserCookie.trim();

  const merged = new Map<string, string>();
  const ingest = (header: string) => {
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (key) merged.set(key, val);
    }
  };
  ingest(browserCookie);
  ingest(normalizedExtra);
  return [...merged.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

// A manual override belongs only to the local browser that applied it. The
// remote session stays in the Vite process. Never forward a loopback handle.
export const DEV_AUTH_COOKIE = 'om_dev_proxy';

export function devProxyCookies(header: string | undefined, owner: string | undefined) {
  let matches = false;
  const cookies = [];
  for (const entry of header?.split(';') ?? []) {
    const pair = entry.trim();
    if (pair.startsWith(DEV_AUTH_COOKIE + '=')) {
      matches = Boolean(owner) && pair === DEV_AUTH_COOKIE + '=' + owner;
    } else if (pair) {
      cookies.push(pair);
    }
  }
  return { matches, upstream: cookies.join('; ') || undefined };
}

// Only the remote Studio backend needs browser provenance rewritten. A local
// OpenTV API checks writes against the original Studio loopback origin.
export function devProxyOriginHeaders(
  headers: { origin?: string; referer?: string },
  remoteOrigin?: string,
) {
  const { origin, referer } = headers;
  if (!remoteOrigin) return { origin, referer };
  const ref = referer && URL.parse(referer);
  return {
    origin: origin && remoteOrigin,
    referer: referer && (ref ? remoteOrigin + ref.pathname + ref.search : remoteOrigin + '/'),
  };
}

export function devProxyAuthHeaders(
  headers: { cookie?: string; authorization?: string },
  local: boolean,
  owner: string | undefined,
  token: string,
  extraCookie: string,
) {
  const { matches, upstream } = devProxyCookies(headers.cookie, owner);
  if (!local || (owner && !matches)) return { cookie: upstream };
  if (token && !headers.authorization) {
    return { cookie: upstream, authorization: /^Bearer\s+/i.test(token) ? token : `Bearer ${token}` };
  }
  return { cookie: mergeCookieHeader(upstream, extraCookie) };
}

/** Minimal `.env.local` parser supporting comments, optional `export`, and single/double quotes. */
export function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = withoutExport.indexOf('=');
    if (eq <= 0) continue;
    const key = withoutExport.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = withoutExport.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2)
      || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}
