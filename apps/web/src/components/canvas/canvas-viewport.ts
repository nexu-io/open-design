import type { CanvasArtboard } from '@open-design/contracts';

export interface CanvasTransform {
  /** Screen-space X translation (px) applied before scaling. */
  x: number;
  /** Screen-space Y translation (px) applied before scaling. */
  y: number;
  /** Uniform zoom scale (1.0 = 100%). */
  scale: number;
}

export interface CanvasBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export type SingleFocusScaleMode = 'fit' | 'fill' | 'percent';

export const CANVAS_MIN_ZOOM = 0.08;
export const CANVAS_MAX_ZOOM = 3;
export const CANVAS_ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.max(CANVAS_MIN_ZOOM, Math.min(CANVAS_MAX_ZOOM, scale));
}

export function screenToCanvas(
  screenX: number,
  screenY: number,
  transform: CanvasTransform,
): { x: number; y: number } {
  return {
    x: (screenX - transform.x) / transform.scale,
    y: (screenY - transform.y) / transform.scale,
  };
}

export function canvasToScreen(
  canvasX: number,
  canvasY: number,
  transform: CanvasTransform,
): { x: number; y: number } {
  return {
    x: canvasX * transform.scale + transform.x,
    y: canvasY * transform.scale + transform.y,
  };
}

/**
 * Zoom around a specific screen-space pivot point (e.g. mouse cursor or
 * viewport center) so the canvas point under the cursor stays stationary.
 */
export function zoomAroundPoint(
  transform: CanvasTransform,
  nextScaleRaw: number,
  pivotScreenX: number,
  pivotScreenY: number,
): CanvasTransform {
  const nextScale = clampZoom(nextScaleRaw);
  const ratio = nextScale / transform.scale;
  return {
    scale: nextScale,
    x: pivotScreenX - (pivotScreenX - transform.x) * ratio,
    y: pivotScreenY - (pivotScreenY - transform.y) * ratio,
  };
}

export function computeArtboardsBounds(
  artboards: ReadonlyArray<Pick<CanvasArtboard, 'x' | 'y' | 'width' | 'height'>>,
): CanvasBounds | null {
  if (artboards.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ab of artboards) {
    if (ab.x < minX) minX = ab.x;
    if (ab.y < minY) minY = ab.y;
    if (ab.x + ab.width > maxX) maxX = ab.x + ab.width;
    if (ab.y + ab.height > maxY) maxY = ab.y + ab.height;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Compute a transform that fits `bounds` neatly inside `(viewportW, viewportH)`
 * with breathing room for the artboard headers and bottom floating capsule.
 */
export function computeFitTransform(
  bounds: CanvasBounds | null,
  viewportW: number,
  viewportH: number,
  padding = { top: 68, right: 56, bottom: 96, left: 56 },
): CanvasTransform {
  if (!bounds || viewportW <= 0 || viewportH <= 0) {
    return { x: 48, y: 64, scale: 0.5 };
  }
  const availW = Math.max(120, viewportW - padding.left - padding.right);
  const availH = Math.max(120, viewportH - padding.top - padding.bottom);
  const rawScale = Math.min(availW / bounds.width, availH / bounds.height, 1);
  const scale = clampZoom(rawScale);
  const contentW = bounds.width * scale;
  const contentH = bounds.height * scale;
  const x = padding.left + (availW - contentW) / 2 - bounds.minX * scale;
  const y = padding.top + (availH - contentH) / 2 - bounds.minY * scale;
  return { x, y, scale };
}

/**
 * Viewport culling check with overscan margin (in screen px) so artboards
 * outside the active viewport stay lightweight skeletons and never freeze the
 * browser with excess live iframes.
 */
export function isArtboardInViewport(
  artboard: Pick<CanvasArtboard, 'x' | 'y' | 'width' | 'height'>,
  transform: CanvasTransform,
  viewportW: number,
  viewportH: number,
  overscanPx = 280,
): boolean {
  if (viewportW <= 0 || viewportH <= 0) return true;
  const left = artboard.x * transform.scale + transform.x;
  const top = artboard.y * transform.scale + transform.y;
  const right = left + artboard.width * transform.scale;
  const bottom = top + artboard.height * transform.scale;
  return (
    right >= -overscanPx
    && left <= viewportW + overscanPx
    && bottom >= -overscanPx
    && top <= viewportH + overscanPx
  );
}

/**
 * Single-artboard focus mode zoom computation (`填满 | 适应 | 100%`).
 */
export function computeSingleFocusScale(
  mode: SingleFocusScaleMode,
  containerW: number,
  containerH: number,
  artboardW: number,
  artboardH: number,
  explicitPercent = 100,
): number {
  if (containerW <= 0 || containerH <= 0 || artboardW <= 0 || artboardH <= 0) {
    return 1;
  }
  if (mode === 'percent') {
    return clampZoom(explicitPercent / 100);
  }
  const padX = 48;
  const padY = 96;
  const availW = Math.max(160, containerW - padX);
  const availH = Math.max(160, containerH - padY);
  if (mode === 'fill') {
    return clampZoom(availW / artboardW);
  }
  return clampZoom(Math.min(availW / artboardW, availH / artboardH, 1));
}
