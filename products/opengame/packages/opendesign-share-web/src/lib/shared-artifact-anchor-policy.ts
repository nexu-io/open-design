import type { ShareComment } from "./share-contract.gen";

/** Older comments may retry their saved locators, including structural paths.
 * The bridge still requires a unique visible target. A structural path can
 * resolve to a reused node; publication age alone no longer prevents that.
 * Anchors captured from a newer publication remain unavailable. */
export function canLocateShareComment(
  comment: Pick<ShareComment, "anchoredVersion" | "elementId">,
  version: number | undefined,
) {
  if (comment.anchoredVersion === undefined || version === undefined)
    return true;
  if (comment.anchoredVersion > version) return false;
  return comment.anchoredVersion === version || !!comment.elementId;
}
