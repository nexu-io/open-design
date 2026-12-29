import { isValidShareCommentContent } from "@vela/shared";

/** Eligibility only: never return a transformed note or truncate a draft. */
export function hasShareCommentContent(note: string): boolean {
  return isValidShareCommentContent(note);
}
