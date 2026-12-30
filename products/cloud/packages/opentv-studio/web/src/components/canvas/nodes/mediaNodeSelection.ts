export interface MediaStageClickContext {
  attachMediaOnClick?: boolean;
  selected?: boolean;
  selectedCount: number;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
}

/**
 * Option A media-node click policy:
 * - Clicking an unselected video surface (or one inside a multi-selection, or with
 *   a multi-select modifier key) must bubble to React Flow so the node becomes
 *   selected and opens its NodeParamDock without unexpectedly starting playback.
 * - In SuperAgent, surface clicks reference the video. Playback uses the HUD.
 * - Otherwise, plain-clicking a single-selected video toggles inline playback.
 */
export function shouldToggleMediaPlayOnStageClick(ctx: MediaStageClickContext): boolean {
  if (ctx.attachMediaOnClick || !ctx.selected || ctx.selectedCount !== 1) return false;
  if (ctx.shiftKey || ctx.metaKey || ctx.ctrlKey) return false;
  return true;
}
