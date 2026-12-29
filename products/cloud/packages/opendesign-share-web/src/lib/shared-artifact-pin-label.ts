import { commentAuthorInitial } from "@/components/shared-artifact/comment-author-avatar";
import { isShareBridgePinDisplay } from "@vela/shared";

/** Match the list avatar with one complete, bounded author grapheme.
 * The bridge guard rejects unsafe or oversized labels without losing the batch. */
export function shareCommentPinLabel(authorName: string): string {
  const initial = commentAuthorInitial(authorName);
  return isShareBridgePinDisplay({ label: initial, colorIndex: 0 })
    ? initial
    : "?";
}
