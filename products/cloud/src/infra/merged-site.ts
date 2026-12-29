/**
 * Merged-site switches: serving this application under another host's path prefix (for example
 * `https://open-design.ai/studio/`). The gateway on that host forwards the full path in passthrough mode (otherwise it strips prefixes)
 * and marks each request it forwards with a trusted header; only those requests get the public base. Unset, or for any
 * other request, nothing changes.
 *
 * The trusted header's name and its check live only here so the platform contract can change in one place.
 */
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { normalizeHostForOrigin, resolveIncomingRequestHost } from './request-host.ts';
import { mergedStudioPath } from '../../shared/merged-studio-path.ts';
import {
  apiPath,
  assetPath,
  createPublicBase,
  isAssetPath,
  isAuthPath,
  isPublicBasePrefix,
  isSiteApiPath,
  renderPublicBaseMeta,
  toPublic,
  type PublicBase,
} from '../../shared/public-base.ts';
import { APP_COMMIT, normalizeAppCommit } from '../../shared/build-info.ts';

/**
 * Set by the merged host's gateway after it validated the Host and proxy chain, and stripped from client requests.
 * Its value is the merged host origin.
 */
export const MERGED_SITE_ORIGIN_HEADER = 'x-od-public-origin';

/** An unset or empty variable takes the default; the parsed value is always a valid prefix. */
const booleanEnv = z.preprocess((value) => {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return value;
  const normalized = value.trim().toLowerCase();
  if (new Set(['1', 'true', 'yes', 'on']).has(normalized)) return true;
  if (new Set(['0', 'false', 'no', 'off', '']).has(normalized)) return false;
  return value;
}, z.boolean());

const prefixEnv = (fallback: string): z.ZodType<string, string | undefined> => z.preprocess(
  value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().default(fallback).refine(isPublicBasePrefix, 'must be a root-relative path prefix such as /studio'),
);

export const mergedSiteEnvSchema = {
  /** Comma-separated merged host origins, such as `https://open-design.ai`. Unset turns every other merged-site switch off. */
  APP_MERGED_SITE_ORIGIN: z.preprocess(
    value => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().optional(),
  ),
  APP_MERGED_SITE_GATEWAY_HOST: z.string().trim().toLowerCase().optional(),
  APP_MERGED_SITE_PAGE_PREFIX: prefixEnv('/studio'),
  APP_MERGED_SITE_API_PREFIX: prefixEnv('/studio/_api/site'),
  APP_MERGED_SITE_AUTH_PREFIX: prefixEnv('/studio/_api/game'),
  /** The build segment is appended per deployment. */
  APP_MERGED_SITE_ASSET_PREFIX: prefixEnv('/studio-assets/game'),
  APP_MERGED_SITE_SESSION_PATH: prefixEnv('/studio'),
  /** Enables the browser-side AMR console-session sign-out on trusted passthrough pages. */
  APP_MERGED_SITE_AMR_SIGNOUT: booleanEnv.default(false),
};

export interface MergedSiteConfig {
  readonly APP_MERGED_SITE_PASSTHROUGH?: boolean;
  readonly APP_MERGED_SITE_GATEWAY_HOST?: string;
  readonly PREVIEW_PUBLIC_ORIGIN?: string;
  readonly APP_PUBLIC_ORIGIN: string;
  readonly APP_COMMIT?: string;
  readonly TRUST_PROXY_HOPS: number;
  readonly APP_MERGED_SITE_ORIGIN?: string;
  readonly APP_MERGED_SITE_PAGE_PREFIX: string;
  readonly APP_MERGED_SITE_API_PREFIX: string;
  readonly APP_MERGED_SITE_AUTH_PREFIX: string;
  readonly APP_MERGED_SITE_ASSET_PREFIX: string;
  readonly APP_MERGED_SITE_SESSION_PATH: string;
  readonly OPENDESIGN_CONSOLE_URL?: string;
  readonly OPENDESIGN_API_URL?: string;
  readonly APP_MERGED_SITE_AMR_SIGNOUT?: boolean;
}

export function mergedSiteOrigins(value: string | undefined): string[] {
  return value ? value.split(',').map(entry => entry.trim().replace(/\/$/, '')) : [];
}

/** Validate all entries and return the effective origin setting for every downstream consumer. */
export function validateMergedSiteConfig(config: MergedSiteConfig, productionCloud: boolean): string | undefined {
  if (!config.APP_MERGED_SITE_ORIGIN) return;
  const hosts = new Set<string>();
  for (const entry of mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN)) {
    const url = URL.parse(entry);
    if (!url || url.origin !== entry || url.hostname.includes('*')) {
      throw new Error('INVALID_CONFIG: Each APP_MERGED_SITE_ORIGIN entry must be an origin without a path or credentials.');
    }
    if (url.protocol !== 'https:' && (productionCloud || url.protocol !== 'http:')) {
      throw new Error('INVALID_CONFIG: APP_MERGED_SITE_ORIGIN must use https (http is accepted outside production for local proxies).');
    }
    if (url.origin === new URL(config.APP_PUBLIC_ORIGIN).origin) {
      throw new Error('INVALID_CONFIG: APP_MERGED_SITE_ORIGIN must differ from APP_PUBLIC_ORIGIN.');
    }
    // Host-only cookies do not distinguish ports or schemes.
    if (hosts.has(url.hostname)) throw new Error('INVALID_CONFIG: APP_MERGED_SITE_ORIGIN requires distinct hostnames.');
    hosts.add(url.hostname);
  }
  // Split-prefix mounts predate gateway host verification and support just one origin.
  if (hosts.size > 1 && !config.APP_MERGED_SITE_PASSTHROUGH) return undefined;
  if (config.APP_MERGED_SITE_PASSTHROUGH) {
    const host = config.APP_MERGED_SITE_GATEWAY_HOST;
    if (!host || !/^[a-z0-9.-]+(?::[0-9]{1,5})?$/.test(host) ||
      host.split(':')[0] === new URL(config.APP_PUBLIC_ORIGIN).hostname) {
      throw new Error('INVALID_CONFIG: APP_MERGED_SITE_GATEWAY_HOST must be a gateway host distinct from the application host.');
    }
  }
  if (config.TRUST_PROXY_HOPS <= 0) {
    throw new Error(`INVALID_CONFIG: APP_MERGED_SITE_ORIGIN requires a trusted gateway (TRUST_PROXY_HOPS > 0) that sets ${MERGED_SITE_ORIGIN_HEADER}.`);
  }
  return config.APP_MERGED_SITE_ORIGIN;
}

export function directApplicationHost(request: Request, expectedHost: string, incoming?: IncomingMessage): boolean {
  if (request.headers.get('host') !== expectedHost) return false;
  if (incoming?.rawHeaders) {
    const hosts = incoming.rawHeaders.filter((name, i) => i % 2 === 0 && name.toLowerCase() === 'host');
    if (hosts.length !== 1) return false;
  }
  const forwarded = request.headers.get('x-forwarded-host');
  return !request.headers.has(MERGED_SITE_ORIGIN_HEADER) &&
    (forwarded === null || forwarded === expectedHost);
}

/** The build segment of public asset paths; it only has to change when the build does. */
function assetBuildSegment(config: MergedSiteConfig): string {
  return normalizeAppCommit(config.APP_COMMIT) ?? APP_COMMIT ?? 'current';
}

/**
 * The gateway replaces X-Forwarded-Host after authenticating the router. As for preview routing,
 * TRUST_PROXY_HOPS enables forwarded host handling, not indexing into a client-controlled list.
 * Require one external host and never allow a forwarded value to override the legacy listener.
 */
export function isPassthroughGateway(config: MergedSiteConfig, request: Request): boolean {
  if (!config.APP_MERGED_SITE_ORIGIN || !config.APP_MERGED_SITE_PASSTHROUGH || !config.APP_MERGED_SITE_GATEWAY_HOST || config.TRUST_PROXY_HOPS <= 0) return false;
  const direct = resolveIncomingRequestHost(request, 0);
  if (direct.split(':')[0].replace(/\.$/, '') === new URL(config.APP_PUBLIC_ORIGIN).hostname) return false;
  const forwarded = request.headers.get('x-forwarded-host');
  if (forwarded !== null && (!forwarded.trim() || forwarded.includes(','))) return false;
  const host = resolveIncomingRequestHost(request, config.TRUST_PROXY_HOPS);
  const gateway = config.APP_MERGED_SITE_GATEWAY_HOST;
  return mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN).some(value => {
    const origin = new URL(value);
    return normalizeHostForOrigin(host, origin) === normalizeHostForOrigin(gateway, origin);
  });
}

/**
 * The public base for a request forwarded by the merged host's gateway, or null for every other request (including
 * whenever the switches are off). Only an exact, single header value equal to the configured origin counts.
 */
export function resolveMergedSiteBase(config: MergedSiteConfig, request: Request): PublicBase | null {
  if (config.APP_MERGED_SITE_PASSTHROUGH && !isPassthroughGateway(config, request)) return null;
  const announced = request.headers.get(MERGED_SITE_ORIGIN_HEADER)?.trim();
  return announced ? configuredMergedSiteBase(config, announced) : null;
}

/** A legacy page can target only the configured site or an explicitly mapped console. */
export function legacyLogoutBase(config: MergedSiteConfig): PublicBase | null {
  if (!config.APP_MERGED_SITE_PASSTHROUGH || !config.APP_MERGED_SITE_AMR_SIGNOUT || !config.OPENDESIGN_API_URL) return null;
  return configuredMergedSiteBase(config) ?? (config.OPENDESIGN_CONSOLE_URL
    ? configuredMergedSiteBase(config, new URL(config.OPENDESIGN_CONSOLE_URL).origin) : null);
}

export function mergedSiteAmrSignoutMeta(config: MergedSiteConfig, request: Request): string {
  if (!config.APP_MERGED_SITE_PASSTHROUGH || !config.APP_MERGED_SITE_AMR_SIGNOUT || !config.OPENDESIGN_API_URL) return '';
  const origin = new URL(config.OPENDESIGN_API_URL).origin;
  const meta = ` data-amr-signout-origin="${origin}" data-amr-signout-enabled="1"`;
  if (resolveMergedSiteBase(config, request)) return meta;
  const app = new URL(config.APP_PUBLIC_ORIGIN);
  const base = legacyLogoutBase(config);
  const host = resolveIncomingRequestHost(request, config.TRUST_PROXY_HOPS);
  if (!base || normalizeHostForOrigin(host, app) !== app.host) return '';
  return meta + ` data-legacy-studio-origin="${app.origin}" data-merged-studio-logout="${base.origin}${publicServerPath('/auth/logout', base)}"`;
}

/** Never infer a default destination when the old host serves several merged sites. */
export function configuredMergedSiteBase(config: MergedSiteConfig, selected?: string): PublicBase | null {
  if (!config.APP_MERGED_SITE_ORIGIN || config.TRUST_PROXY_HOPS <= 0) return null;
  const origins = mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN);
  if (origins.length > 1 && !config.APP_MERGED_SITE_PASSTHROUGH) return null;
  const origin = selected ?? (origins.length === 1 ? origins[0] : undefined);
  if (!origin || !origins.includes(origin)) return null;
  if (config.APP_MERGED_SITE_PASSTHROUGH) {
    const prefix = config.APP_MERGED_SITE_PAGE_PREFIX;
    return createPublicBase({
      origin,
      pagePrefix: prefix, apiPrefix: prefix, authPrefix: prefix, assetPrefix: prefix,
    });
  }
  return createPublicBase({
    origin,
    pagePrefix: config.APP_MERGED_SITE_PAGE_PREFIX,
    apiPrefix: config.APP_MERGED_SITE_API_PREFIX,
    authPrefix: config.APP_MERGED_SITE_AUTH_PREFIX,
    assetPrefix: `${config.APP_MERGED_SITE_ASSET_PREFIX}/${assetBuildSegment(config)}`,
  });
}

/**
 * Response header a merged-host route sets when its `Location` is deliberately an application-host URL (the sign-in
 * hand-off start): the translation middleware then leaves the `Location` as is and removes the header.
 */
export const MERGED_SITE_KEEP_LOCATION_HEADER = 'x-merged-site-keep-location';

/** The Studio document's `Vary`, keyed on the gateway header too while the merged origin is configured. */
export function mergedSiteVary(config: MergedSiteConfig, vary: string): string {
  return config.APP_MERGED_SITE_ORIGIN ? `${vary}, X-OD-Public-Origin` : vary;
}

/**
 * Public path for an internal one the server hands to the browser: sign-in and API routes go under their prefixes,
 * static build files under the asset prefix, and everything else is a page. Other values are returned unchanged.
 */
export function publicServerPath(path: string, base: PublicBase): string {
  const pathname = path.startsWith('/') ? path.split(/[?#]/, 1)[0] : '';
  if (isAuthPath(pathname) || isSiteApiPath(pathname)) return apiPath(path, base);
  if (isAssetPath(pathname)) return assetPath(path, base);
  if (pathname === base.pagePrefix || pathname.startsWith(`${base.pagePrefix}/`)) {
    if ([base.apiPrefix, base.authPrefix, base.assetPrefix].some(prefix =>
      prefix !== base.pagePrefix && (pathname === prefix || pathname.startsWith(`${prefix}/`)))) {
      return path;
    }
    const relative = path.slice(base.pagePrefix.length);
    const relativePathname = relative.split(/[?#]/, 1)[0];
    if (
      (base.apiPrefix === base.pagePrefix && isSiteApiPath(relativePathname))
      || (base.authPrefix === base.pagePrefix && isAuthPath(relativePathname))
      || (base.assetPrefix === base.pagePrefix && isAssetPath(relativePathname))
    ) {
      return path;
    }
    if (relativePathname.startsWith('/studios/') || /^\/mcp-setup\/?$/.test(relativePathname)) {
      return base.pagePrefix + mergedStudioPath(relative);
    }
    return path;
  }
  if (pathname.startsWith('/studios/') || /^\/mcp-setup\/?$/.test(pathname)) {
    return toPublic(mergedStudioPath(path), base);
  }
  return toPublic(path, base);
}

/** Redirect or link target as the merged host's browser must see it; foreign and relative targets stay unchanged. */
export function publicLocation(location: string, base: PublicBase, appOrigin: string): string {
  if (location.startsWith('/') && !location.startsWith('//') && !location.startsWith('/\\')) {
    return publicServerPath(location, base);
  }
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    // fail-open: a relative or malformed target is the handler's own value and is forwarded as is.
    return location;
  }
  if (url.origin !== appOrigin) return location;
  return base.origin + publicServerPath(url.pathname + url.search + url.hash, base);
}

/**
 * A `Set-Cookie` value scoped to the merged host's paths: `Path=/` becomes the session path and other paths move
 * under the public prefix that serves them (for example `Path=/auth` under the sign-in prefix). Cookies are host-only,
 * so the application host's cookies are unaffected.
 */
export function publicSetCookie(cookie: string, base: PublicBase, sessionPath: string): string {
  return cookie.replace(/(;\s*Path=)([^;]*)/i, (_, lead: string, path: string) => {
    const value = path.trim();
    if (value === '/') return lead + sessionPath;
    return lead + (value.startsWith('/') ? publicServerPath(value, base) : value);
  });
}

/** Root-relative references in element attributes and CSS `url()` of the Studio document. */
const DOCUMENT_REFERENCE = /(\s(?:src|href)=["']|url\(\s*["']?)(\/(?![/\\])[^"'()\s>]*)/g;

/**
 * The Studio document for the merged host: the public base element, and its static files and preloads moved under
 * the asset and API prefixes. Page links are left to the Studio, which reads the element.
 */
export function rewriteMergedSiteDocument(html: string, base: PublicBase): string {
  const rewritten = html.replace(DOCUMENT_REFERENCE, (match, lead: string, path: string) => {
    const pathname = path.split(/[?#]/, 1)[0];
    if (pathname.startsWith('/opentv-app/')) return lead + toPublic(path, base);
    if (isAssetPath(pathname)) return lead + assetPath(path, base);
    if (isAuthPath(pathname) || isSiteApiPath(pathname)) return lead + apiPath(path, base);
    return match;
  });
  // A function replacement inserts the element literally, whatever `$` sequences the configured values contain.
  return rewritten.replace('</head>', () => `${renderPublicBaseMeta(base)}</head>`);
}

/** Root-relative references in attributes, CSS `url()` and `<meta http-equiv="refresh">` targets of a server page. */
const PAGE_REFERENCE = /(\s(?:src|href)=["']|url\(\s*["']?|content=["']\d+;\s*url=)(\/(?![/\\])[^"'()\s>]*)/gi;

/**
 * A small server-rendered page (sign-in notices and hand-offs) for the merged host: every root-relative link, file
 * and refresh target moves to its public path. Helpers are idempotent, so already public paths stay as they are.
 */
export function rewriteMergedSitePage(html: string, base: PublicBase): string {
  return html.replace(PAGE_REFERENCE, (_, lead: string, path: string) => lead + publicServerPath(path, base));
}

/** The Studio document for a request: rewritten for the merged host, otherwise returned as is. */
export function renderMergedSiteDocument(html: string, config: MergedSiteConfig, request: Request): string {
  const base = resolveMergedSiteBase(config, request);
  if (!base) return html;
  const document = config.APP_MERGED_SITE_PASSTHROUGH
    ? html.replace('</head>', '<meta name="od-disable-draft-carry"></head>')
    : html;
  return rewriteMergedSiteDocument(document, base);
}
