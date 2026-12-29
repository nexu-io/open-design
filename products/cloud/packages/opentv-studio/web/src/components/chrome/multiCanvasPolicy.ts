/**
 * Single source of truth for MultiCanvas UI visibility across cloud and desktop modes.
 *
 * In cloud mode (`MultiCanvas: false`), new projects follow the 1-project = 1-canvas rule:
 * the "+ New Canvas" button is hidden, single-canvas projects hide the switcher dropdown,
 * and applying a template creates a fresh project instead of appending a second canvas.
 * Legacy cloud projects that already have multiple canvases retain switcher access so
 * existing secondary canvases remain reachable.
 */
export interface MultiCanvasUiState {
  canCreateCanvas: boolean;
  showCanvasSwitcher: boolean;
  applyTemplateMode: 'new-canvas' | 'new-project';
}

export function resolveMultiCanvasUiState(
  multiCanvasEnabled: boolean,
  canvasCount: number,
): MultiCanvasUiState {
  return {
    canCreateCanvas: multiCanvasEnabled,
    showCanvasSwitcher: multiCanvasEnabled || canvasCount > 1,
    applyTemplateMode: multiCanvasEnabled ? 'new-canvas' : 'new-project',
  };
}
