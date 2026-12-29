import type { ShareComment } from "@/lib/share-contract.gen";

/** Relay sequences must not move late-synced or updated comments. Immutable
 * IDs keep equal creation timestamps stable across reads. */
export function newestShareCommentsFirst<
  T extends Pick<ShareComment, "createdAt" | "id">,
>(comments: readonly T[]): T[] {
  return [...comments].sort(
    (a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id),
  );
}
