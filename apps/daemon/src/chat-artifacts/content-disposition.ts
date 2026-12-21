// How a snapshot's bytes leave the daemon.
//
// Two questions are answered together so a caller cannot take one without the
// other: may the browser render these bytes inline in the app's own origin, and
// what keeps a direct navigation from rendering them as a document?
//
// Raster image / video / audio bytes are inert once parsed, so they are served
// under their declared type. SVG is the case that must not be lost: a chat card
// renders a `.svg` snapshot through `<img>`, and `<img>` refuses the
// `application/octet-stream` fallback (issue #10059). SVG is also a document
// that can carry script, so it is served under a sandboxing CSP (no script, no
// network) AND keeps the attachment disposition that makes a direct navigation
// download instead of rendering in the app origin. Everything else stays a
// download: a snapshot must never execute script in the app's own origin.

export interface SnapshotResponseContent {
  /** The `Content-Type` the response must send. */
  contentType: string;
  /** Set only for declared types that are documents in disguise. */
  contentSecurityPolicy?: string;
  /** Whether the response must keep an attachment disposition. */
  attachment: boolean;
}

/** Mime types that stay inert when a browser renders them inline. */
const INERT_INLINE_MIME = /^(?:image\/(?:png|jpeg|gif|webp|avif)|video\/[a-z0-9.+-]+|audio\/[a-z0-9.+-]+)$/iu;

/** Renderable as an image via `<img>`, but a scriptable document when navigated to. */
const SCRIPTABLE_IMAGE_MIME = /^image\/svg\+xml$/iu;

/** No script, no network, no navigation — only the drawing itself. */
export const SANDBOXED_IMAGE_CSP =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";

export function snapshotResponseContent(declared: string): SnapshotResponseContent {
  if (INERT_INLINE_MIME.test(declared)) {
    return { contentType: declared, attachment: false };
  }
  if (SCRIPTABLE_IMAGE_MIME.test(declared)) {
    return {
      contentType: declared,
      contentSecurityPolicy: SANDBOXED_IMAGE_CSP,
      attachment: true,
    };
  }
  return { contentType: 'application/octet-stream', attachment: true };
}
