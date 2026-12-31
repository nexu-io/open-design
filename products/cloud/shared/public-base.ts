/**
 * Public base of the merged site: the one source of truth for translating the paths the Studio uses internally (`/`,
 * `/motion-api/...`, `/auth/...`, `/editor-assets/...`) into the prefixed paths a browser sees when the gateway serves
 * this application under another host (for example `https://open-design.ai/studio/`).
 *
 * The server only describes the base, in a `<meta name="od-public-base">` element, for requests the gateway
 * marks as coming from the merged host. Without that element every helper returns its input unchanged, so the default
 * deployment keeps its current URLs. The gateway translates the prefixed paths back to the internal ones.
 *
 * Browser safe: no Node built-ins. The exported names and signatures are a contract for Studio consumers.
 */

export const PUBLIC_BASE_META_NAME = 'od-public-base';

export interface PublicBase {
  /** Merged host origin, for example `https://open-design.ai`. */
  readonly origin: string;
  /** Page routes: `/studio` serves `/` and `/studio/editor/x` serves `/editor/x`. */
  readonly pagePrefix: string;
  /** Application API routes: `/studio/_api/site/motion-api/x` serves `/motion-api/x`. */
  readonly apiPrefix: string;
  /** Sign-in routes: `/studio/_api/game/auth/x` serves `/auth/x`. */
  readonly authPrefix: string;
  /** Static build files, including the build segment: `/studio-assets/game/<build>/editor-assets/x` serves `/editor-assets/x`. */
  readonly assetPrefix: string;
}

/** A root-relative prefix of one or more plain segments, without a trailing slash, `.` or `..` segments. */
const PREFIX_PATTERN = /^(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+$/;

/** Root-relative paths the Studio sends to its own server (besides sign-in), listed by their first segment. */
const SITE_API_SEGMENTS: ReadonlySet<string> = new Set([
  'api',
  'motion-api',
  'cloud-api',
  'design-api',
  'mcp',
  'mcp-ui',
  'connect',
  'sessions',
  'share',
  'web',
  '__hyperframes_config',
]);

/** Static build files the server serves from fixed roots. */
const ASSET_SEGMENTS: ReadonlySet<string> = new Set(['editor-assets', 'guide-assets', 'design-system', 'motion-starters', 'motion-hover']);

export function isPublicBasePrefix(value: unknown): value is string {
  return typeof value === 'string' && PREFIX_PATTERN.test(value) && !value.split('/').some(segment => segment === '.' || segment === '..');
}

function httpOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin === value ? url.origin : null;
  } catch {
    // fail-open: an unparsable origin means no base, which keeps every path unchanged.
    return null;
  }
}

/** Validates every field; returns null (no base) when any is malformed, so a bad base never half-applies. */
export function createPublicBase(input: Partial<Record<keyof PublicBase, unknown>>): PublicBase | null {
  const origin = httpOrigin(input.origin);
  const { pagePrefix, apiPrefix, authPrefix, assetPrefix } = input;
  if (!origin || !isPublicBasePrefix(pagePrefix) || !isPublicBasePrefix(apiPrefix) ||
    !isPublicBasePrefix(authPrefix) || !isPublicBasePrefix(assetPrefix)) {
    return null;
  }
  return Object.freeze({ origin, pagePrefix, apiPrefix, authPrefix, assetPrefix });
}

const META_ATTRIBUTES = {
  origin: 'data-origin',
  apiPrefix: 'data-api',
  authPrefix: 'data-auth',
  assetPrefix: 'data-assets',
} as const;

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Server side: the element that announces the base to the Studio. */
export function renderPublicBaseMeta(base: PublicBase): string {
  return `<meta name="${PUBLIC_BASE_META_NAME}" content="${escapeAttribute(base.pagePrefix)}"` +
    ` ${META_ATTRIBUTES.origin}="${escapeAttribute(base.origin)}"` +
    ` ${META_ATTRIBUTES.apiPrefix}="${escapeAttribute(base.apiPrefix)}"` +
    ` ${META_ATTRIBUTES.authPrefix}="${escapeAttribute(base.authPrefix)}"` +
    ` ${META_ATTRIBUTES.assetPrefix}="${escapeAttribute(base.assetPrefix)}">`;
}

interface AttributeSource {
  getAttribute(name: string): string | null;
}

/** Reads a base from the meta element; null when absent or invalid. */
export function parsePublicBaseMeta(element: AttributeSource | null | undefined): PublicBase | null {
  if (!element) return null;
  return createPublicBase({
    origin: element.getAttribute(META_ATTRIBUTES.origin),
    pagePrefix: element.getAttribute('content'),
    apiPrefix: element.getAttribute(META_ATTRIBUTES.apiPrefix),
    authPrefix: element.getAttribute(META_ATTRIBUTES.authPrefix),
    assetPrefix: element.getAttribute(META_ATTRIBUTES.assetPrefix),
  });
}

interface MetaDocument {
  querySelector(selectors: string): AttributeSource | null;
}

let cachedDocument: MetaDocument | null = null;
let cachedBase: PublicBase | null = null;

/**
 * The base announced by the current document, read once per document. Null outside a browser, without the element,
 * or when the element is invalid; every helper then returns its input unchanged.
 */
export function readPublicBase(doc: MetaDocument | null | undefined = globalThis.document as MetaDocument | undefined): PublicBase | null {
  if (!doc) return null;
  if (doc !== cachedDocument) {
    cachedDocument = doc;
    cachedBase = parsePublicBaseMeta(doc.querySelector(`meta[name="${PUBLIC_BASE_META_NAME}"]`));
  }
  return cachedBase;
}

/** Tests only: forget the document read by `readPublicBase`. */
export function resetPublicBaseCache(): void {
  cachedDocument = null;
  cachedBase = null;
}

interface SplitPath {
  /** Present for an absolute URL on the base origin; empty for a root-relative path. */
  readonly origin: string;
  readonly pathname: string;
  /** Query and fragment, unchanged. */
  readonly suffix: string;
}

/**
 * Splits a root-relative path, or an absolute URL on the base origin. Other values (relative paths, protocol-relative
 * and foreign URLs, `data:`/`blob:` URLs) are not ours to translate and yield null.
 */
function splitPath(input: string, base: PublicBase): SplitPath | null {
  let origin = '';
  let rest = input;
  if (!input.startsWith('/')) {
    if (!/^https?:\/\//i.test(input)) return null;
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      // fail-open: a malformed URL is not ours to translate and passes through unchanged.
      return null;
    }
    if (url.origin !== base.origin) return null;
    origin = url.origin;
    rest = url.pathname + url.search + url.hash;
  }
  if (rest.startsWith('//') || rest.startsWith('/\\')) return null;
  const end = rest.search(/[?#]/);
  return end < 0
    ? { origin, pathname: rest, suffix: '' }
    : { origin, pathname: rest.slice(0, end), suffix: rest.slice(end) };
}

function hasPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function firstSegment(pathname: string): string {
  return pathname.split('/')[1] ?? '';
}

function join(split: SplitPath, pathname: string): string {
  return split.origin + pathname + split.suffix;
}

/** Internal page path → public page path: `/editor/x` → `/studio/editor/x`, `/` → `/studio/`. Idempotent. */
export function toPublic(input: string, base: PublicBase | null = readPublicBase()): string {
  if (!base) return input;
  const split = splitPath(input, base);
  if (!split || hasPrefix(split.pathname, base.pagePrefix)) return input;
  return join(split, base.pagePrefix + split.pathname);
}

/**
 * Public page path → internal page path: `/studio/editor/x` → `/editor/x`, `/studio` → `/`. Other paths, including
 * public API, sign-in and asset paths nested under the page prefix, are unchanged.
 */
export function fromPublic(input: string, base: PublicBase | null = readPublicBase()): string {
  if (!base) return input;
  const split = splitPath(input, base);
  if (!split || !hasPrefix(split.pathname, base.pagePrefix)) return input;
  // API, sign-in and asset prefixes may sit under the page prefix (the defaults do); they are not page paths.
  if ([base.apiPrefix, base.authPrefix, base.assetPrefix].some(prefix =>
    prefix !== base.pagePrefix && hasPrefix(split.pathname, prefix))) return input;
  const internal = split.pathname.slice(base.pagePrefix.length);
  if (base.pagePrefix === base.apiPrefix && (internal.startsWith('//') || internal.startsWith('/\\'))) return input;
  if (base.apiPrefix === base.pagePrefix && isSiteApiPath(internal)) return input;
  if (base.authPrefix === base.pagePrefix && isAuthPath(internal)) return input;
  if (base.assetPrefix === base.pagePrefix && isAssetPath(internal)) return input;
  return join(split, internal || '/');
}

/** Whether a path is a sign-in route (`/auth` and below), which the gateway serves under the auth prefix. */
export function isAuthPath(pathname: string): boolean {
  return firstSegment(pathname) === 'auth';
}

/** Whether a root-relative path is one of the server's own API routes (sign-in excluded; see `isAuthPath`). */
export function isSiteApiPath(pathname: string): boolean {
  return pathname.startsWith('/') && SITE_API_SEGMENTS.has(firstSegment(pathname));
}

/** Whether a root-relative path is a static build file served from a fixed root. */
export function isAssetPath(pathname: string): boolean {
  return pathname.startsWith('/') && ASSET_SEGMENTS.has(firstSegment(pathname));
}

/**
 * Internal server path → public path for requests the Studio makes: `/auth/x` goes under the auth prefix and every
 * other root-relative path under the API prefix. Callers decide which paths are API calls (see `isSiteApiPath`).
 * Idempotent.
 */
export function apiPath(input: string, base: PublicBase | null = readPublicBase()): string {
  if (!base) return input;
  const split = splitPath(input, base);
  if (!split || hasPrefix(split.pathname, base.apiPrefix) || hasPrefix(split.pathname, base.authPrefix)) return input;
  return join(split, (isAuthPath(split.pathname) ? base.authPrefix : base.apiPrefix) + split.pathname);
}

/** Internal static file path → public asset path: `/editor-assets/x` → `/studio-assets/game/<build>/editor-assets/x`. Idempotent. */
export function assetPath(input: string, base: PublicBase | null = readPublicBase()): string {
  if (!base) return input;
  const split = splitPath(input, base);
  if (!split || hasPrefix(split.pathname, base.assetPrefix)) return input;
  return join(split, base.assetPrefix + split.pathname);
}
