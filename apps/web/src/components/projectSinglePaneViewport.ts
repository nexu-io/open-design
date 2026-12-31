// Below this width the project view shows the chat and the workspace one at
// a time, full width (see the `@media (max-width: 760px)` block for
// `.app > .split` in styles/shell.css): the chat by default, the workspace in
// focus mode. Keep this query and that media block in step.
export const PROJECT_SINGLE_PANE_QUERY = '(max-width: 760px)';

export function matchesProjectSinglePaneViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(PROJECT_SINGLE_PANE_QUERY).matches;
}
