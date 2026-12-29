export interface MediaStageClickContext {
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
 * - Plain-clicking an already single-selected video surface toggles inline playback.
 */
export function shouldToggleMediaPlayOnStageClick(ctx: MediaStageClickContext): boolean {
  if (!ctx.selected || ctx.selectedCount !== 1) return false;
  if (ctx.shiftKey || ctx.metaKey || ctx.ctrlKey) return false;
  return true;
}
