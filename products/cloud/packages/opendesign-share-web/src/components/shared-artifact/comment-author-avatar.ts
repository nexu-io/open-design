/**
 * Avatar swatch and glyph for a comment author, display-only.
 *
 * The palette and hash are the OD client's frozen mirror, kept in
 * `apps/web/src/lib/comment-author-avatar-contract.gen.ts` alongside this
 * repo's other `.gen.ts` contract mirrors (see `share-contract.gen.ts`,
 * `share-sync-contract.gen.ts`) with SHA-256 provenance against
 * `FileViewer.tsx`. Do not re-pick colors here, and do not "improve" the
 * hash: `share-contract.gen.ts` freezes `authorKey`'s length and casing
 * precisely because both ends index a fixed palette with it, and a second
 * implementation is how one surface silently renders another color.
 *
 * The seed is {@link ShareCommentAuthor.authorKey} — a stable author identity
 * and a display seed, nothing else. It is not keyed on the name, on first
 * appearance or on a list index, and two authors colliding on one swatch is
 * allowed: the color is not an identity. Resolving it needs no request: the
 * share page must never reach the member directory, and never reads an
 * account's own picture, so nothing here may become a lookup.
 */
export {
  COMMENT_AUTHOR_AVATAR_COLORS,
  commentAuthorAvatarColor,
} from "@/lib/comment-author-avatar-contract.gen";

/**
 * First GRAPHEME of the display name, so a CJK name shows its first character
 * and neither a combining mark nor a multi-code-point emoji (ZWJ sequence,
 * skin-tone modifier, flag) is cut in half. `name[0]` and even a code-point
 * split both break those. An empty name falls back to `?`.
 *
 * This is deliberately stricter than the OD client's code-point version: the
 * product ruling requires whole graphemes, and a glyph is local presentation,
 * unlike the palette index the two ends must agree on.
 */
export function commentAuthorInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const first = firstGrapheme(trimmed);
  return (first || "?").toUpperCase();
}

/** `Intl.Segmenter` is beyond this project's TS lib, so state the one call. */
type GraphemeSegmenter = new (
  locales: undefined,
  options: { granularity: "grapheme" },
) => { segment: (input: string) => Iterable<{ segment: string }> };

function firstGrapheme(value: string): string {
  const Segmenter = (Intl as { Segmenter?: GraphemeSegmenter }).Segmenter;
  if (Segmenter) {
    const [segment] = new Segmenter(undefined, {
      granularity: "grapheme",
    }).segment(value);
    if (segment) return segment.segment;
  }
  // Code-point fallback where Intl.Segmenter is unavailable: still never
  // splits a surrogate pair, which is the half that renders as garbage.
  const [codePoint] = Array.from(value);
  return codePoint ?? "";
}
