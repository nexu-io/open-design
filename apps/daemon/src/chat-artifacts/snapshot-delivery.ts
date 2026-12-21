// How snapshot bytes are delivered over HTTP.
//
// The route has to answer two questions that must agree with each other: may
// the browser render these bytes inline in the app's own origin, and which
// cache contract applies to that answer?
//
// Raster image / video / audio bytes stay inert when rendered inline. SVG is
// renderable too — a chat card draws a `.svg` snapshot through `<img>` — but it
// is a scriptable document when navigated to directly, so it is served under a
// sandboxing CSP and keeps the attachment disposition that makes a direct
// navigation download. Everything else stays an octet-stream download: a
// snapshot must never execute script in the app's own origin (issue #10059).
//
// CACHE: the SVG answer differs from the generic download answer for the SAME
// snapshot id, so it may not reuse that answer's strong ETag or its year-long
// immutable lifetime. A browser that cached the old octet-stream response would
// keep replaying it. The SVG variant carries its own ETag and revalidates
// (`no-cache`), and the projected `/content` URL carries a version marker
// (`refs.ts`) so an upgrade addresses a URL the old cache never saw.

export interface SnapshotResponse {
  /** The `Content-Type` the response must send. */
  contentType: string;
  /** Set only for declared types that are documents in disguise. */
  contentSecurityPolicy?: string;
  /** Whether the response must keep an attachment disposition. */
  attachment: boolean;
  /** Suffix appended to the digest ETag so this variant never answers for another. */
  etagVariant: string;
  /** The `Cache-Control` this answer is allowed to carry. */
  cacheControl: string;
}

/** Mime types that stay inert when a browser renders them inline. */
const INERT_INLINE_MIME = /^(?:image\/(?:png|jpeg|gif|webp|avif)|video\/[a-z0-9.+-]+|audio\/[a-z0-9.+-]+)$/iu;

/** Renderable as an image via `<img>`, but a scriptable document when navigated to. */
const SCRIPTABLE_IMAGE_MIME = /^image\/svg\+xml$/iu;

/** No script, no network, no navigation — only the drawing itself. */
export const SANDBOXED_IMAGE_CSP =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'";

/** Content addressing makes the generic download answer genuinely immutable. */
const IMMUTABLE_CACHE = 'private, max-age=31536000, immutable';

/** The SVG variant must be revalidated, so a wrong old answer cannot stick. */
const REVALIDATING_CACHE = 'private, no-cache';

export function snapshotResponse(declared: string): SnapshotResponse {
  // Parameters (`; charset=...`) do not change which type this is, but they do
  // stay on the Content-Type we send.
  const essential = declared.split(';', 1)[0]!.trim();
  if (INERT_INLINE_MIME.test(essential)) {
    return {
      contentType: declared,
      attachment: false,
      etagVariant: '',
      cacheControl: IMMUTABLE_CACHE,
    };
  }
  if (SCRIPTABLE_IMAGE_MIME.test(essential)) {
    return {
      contentType: declared,
      contentSecurityPolicy: SANDBOXED_IMAGE_CSP,
      attachment: true,
      etagVariant: '-sandboxed-image',
      cacheControl: REVALIDATING_CACHE,
    };
  }
  return {
    contentType: 'application/octet-stream',
    attachment: true,
    etagVariant: '',
    cacheControl: IMMUTABLE_CACHE,
  };
}
