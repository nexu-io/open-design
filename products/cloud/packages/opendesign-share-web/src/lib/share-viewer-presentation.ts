/**
 * A share link can ask the viewer for a presentation, never for access.
 * - `comments=off` shows the work without the review UI.
 * - `kind=game` is an OpenMotion game share: no review UI, plus the
 *   "made with OpenMotion" bar with one-click Remix.
 * The comment API is unchanged; these are display choices carried by the link.
 */
export type ShareViewerPresentation = {
  commentsHidden: boolean;
  game: boolean;
};

export function shareViewerPresentation(
  search: string,
): ShareViewerPresentation {
  const params = new URLSearchParams(search);
  const game = params.get("kind") === "game";
  return { game, commentsHidden: game || params.get("comments") === "off" };
}
