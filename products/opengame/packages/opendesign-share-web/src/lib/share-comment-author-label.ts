import type { ShareCommentAuthor } from "./share-contract.gen";

/** Presentation only. Use only supplied name/email, never IDs, local-part guesses or a directory. */
export function resolveShareUsername(
  name: string | null | undefined,
  email: string | null | undefined,
  fallback: string,
): string {
  return name?.trim() || email?.trim() || fallback;
}

/** Historical nonblank snapshots have no provenance tag; preserve, do not guess. */
export function shareCommentAuthorLabel(
  author: ShareCommentAuthor,
  fallback: string,
): string {
  return resolveShareUsername(author.displayName, undefined, fallback);
}
