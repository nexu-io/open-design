export const MIN_CENTER_WIDTH = 400;
export const MIN_VIEWER_WIDTH = 320;
const RESIZER_SIZE = 1;
const MIN_STACKED_CHAT_HEIGHT = 220;
const MIN_STACKED_VIEWER_HEIGHT = 160;
const STACKED_MOTION_EDITOR_HEIGHT = 480;

export function splitWidth(totalWidth: number, sidebarWidth: number) {
  return Math.max(0, Math.floor(totalWidth - sidebarWidth - RESIZER_SIZE));
}

export function clampSuperAgentViewerWidth(desiredWidth: number, totalWidth: number, sidebarWidth: number): number {
  const available = splitWidth(totalWidth, sidebarWidth);
  const maxViewer = available - MIN_CENTER_WIDTH;
  return Math.max(MIN_VIEWER_WIDTH, Math.min(maxViewer, Math.round(desiredWidth)));
}

export function stackedArtifactViewerHeight(totalHeight: number, preferredHeight: number | null, motionEditor = false) {
  const available = Math.max(0, totalHeight - RESIZER_SIZE);
  // On short screens, let both panes share the available height.
  const min = Math.min(MIN_STACKED_VIEWER_HEIGHT, Math.floor(available * 0.35));
  const max = available - Math.min(MIN_STACKED_CHAT_HEIGHT, Math.floor(available * 0.58));
  const defaultHeight = Math.max(available * 0.52, motionEditor ? STACKED_MOTION_EDITOR_HEIGHT : 0);
  const value = Math.max(min, Math.min(max, Math.round(preferredHeight ?? defaultHeight)));
  return { min, max, value };
}
