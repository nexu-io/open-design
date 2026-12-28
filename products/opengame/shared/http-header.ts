/**
 * One download-header rule for every response that hands a file to the browser.
 *
 * A raw quote or backslash must never reach the header value: Node rejects CRLF with
 * ERR_INVALID_CHAR, but it passes a bare quote through, so the plain parameter has to be
 * sanitised while the exact name travels in the RFC 5987 extended parameter.
 */
export function encodedFilename(filename: string) {
  return encodeURIComponent(filename).replace(/[!'()*]/g, character =>
    '%' + character.charCodeAt(0).toString(16).toUpperCase());
}

/** Strip anything that cannot sit safely inside a quoted header value. */
export function plainFilename(value: string) {
  return value.replace(/[^\x20-\x7e]|["\\]/g, '_');
}

/**
 * Keep a response out of shared caches. Cloudflare reads `Cloudflare-CDN-Cache-Control` and `CDN-Cache-Control`
 * before `Cache-Control`, so private responses state the edge rule explicitly instead of relying on the browser one.
 */
export const EDGE_NO_STORE_HEADERS = {
  'CDN-Cache-Control': 'no-store',
  'Cloudflare-CDN-Cache-Control': 'no-store',
} as const;

/** Keep a response out of browser and edge caches. */
export const NO_STORE_HEADERS = { 'Cache-Control': 'no-store', ...EDGE_NO_STORE_HEADERS } as const;

export function attachmentDisposition(filename: string, plain: string = filename) {
  return `attachment; filename="${plainFilename(plain)}"; filename*=UTF-8''${encodedFilename(filename)}`;
}
