import { AUTH_REQUEST } from '../../../packages/observability/auth-privacy';
import { apiRelativePath } from '../../../shared/api-paths';
import { currentTrackingContext } from '../../../tracking/browser-attribution';

// Keep signed-storage and cross-origin play redirects free of custom headers.
// A header on the same-origin first hop travels to the destination and can
// trigger a CORS preflight there. The storage families mirror the exclusions in
// packages/observability/browser.ts; game play may also redirect off-origin.
const redirectingAssetRoutes = [
  /^\/projects\/[^/]+\/(?:preview|sprite-sheet|image-thumbnail|thumbnail|renders\/file)(?:\/|$)/,
  /^\/assets\/[^/]+\/versions\/[^/]+\/(?:file|thumbnail)(?:\/|$)/,
  /^\/(?:render|exports)\/[^/]+\/(?:view|download)(?:\/|$)/,
  /^\/project-archives\/[^/]+\/file(?:\/|$)/,
  /^\/templates\/[^/]+\/(?:source|poster|preview)(?:\/|$)/,
  /^\/template-source(?:\/|$)/,
  /^\/games\/[^/]+\/play(?:\/|$)/,
];

/** Only same-origin Studio API requests that stay on the API origin receive the landing context. */
export function trackingContextForRequest(input: RequestInfo | URL): string | undefined {
  if (typeof window === 'undefined') return undefined;
  let url: URL;
  try {
    url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, document.baseURI);
  } catch {
    return undefined;
  }
  const path = apiRelativePath(url.pathname);
  if (url.origin !== window.location.origin || !path || AUTH_REQUEST.test(url.href) || redirectingAssetRoutes.some(route => route.test(path))) return undefined;
  return currentTrackingContext();
}

export function trackingContextRequestInit(input: RequestInfo | URL, init?: RequestInit): RequestInit | undefined {
  const context = trackingContextForRequest(input);
  if (!context) return init;
  // RequestInit.headers replaces Request.headers when supplied, just as native fetch does.
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (headers.get('X-Tracking-Context') === context) return init;
  headers.set('X-Tracking-Context', context);
  return { ...init, headers };
}

/**
 * Cover every application API fetch, including callers following server-returned
 * URLs rather than going through gatewayRequest/motionApi. Install before the
 * shell or lazy routes can start fetching. Other origins, asset redirects and paths are untouched.
 */
export function installTrackingContextFetch(host: Window = window): () => void {
  if (typeof host.fetch !== 'function') return () => {};
  const original = host.fetch;
  const wrapped: typeof fetch = (input, init) => original.call(host, input, trackingContextRequestInit(input, init));
  host.fetch = wrapped;
  return () => { if (host.fetch === wrapped) host.fetch = original; };
}
