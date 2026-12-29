import type { ShareBridgeViewportRect } from "@vela/shared";
/** Convert untrusted iframe viewport geometry; clamp only within visible canvas. */
export function shareCardPlacement(
  anchor: ShareBridgeViewportRect,
  frame: { left: number; top: number; width: number; height: number },
  height: number,
  viewportWidth: number,
  viewportHeight: number,
) {
  const minX = Math.max(0, frame.left) + 8;
  const minY = Math.max(0, frame.top) + 8;
  const maxX = Math.min(viewportWidth, frame.left + frame.width) - 8;
  const maxY = Math.min(viewportHeight, frame.top + frame.height) - 8;
  const width = Math.max(0, Math.min(320, maxX - minX));
  const maxHeight = Math.max(0, maxY - minY);
  const sx = frame.width / anchor.viewportWidth;
  const sy = frame.height / anchor.viewportHeight;
  const top = frame.top + anchor.top * sy;
  const leftEdge = frame.left + anchor.left * sx;
  const rightEdge = leftEdge + anchor.width * sx;
  const cardHeight = Math.min(height, maxHeight);
  const maxTop = maxY - cardHeight;
  const right = rightEdge + 12;
  const leftSide = leftEdge - width - 12;
  // 1. right of the target, 2. left of it, 3. inside its visible top-right
  // corner: a block wider than the canvas never collapses to the top-left.
  const inside = !(right + width <= maxX) && !(leftSide >= minX);
  const visibleTop = Math.max(top, minY - 8);
  const visibleRight = Math.min(rightEdge, maxX + 8);
  const left = inside
    ? Math.min(maxX - width, visibleRight - width - 12)
    : right + width <= maxX
      ? right
      : leftSide;
  return {
    position: "fixed" as const,
    left: Math.max(minX, Math.min(maxX - width, left)),
    top: Math.max(
      minY,
      Math.min(maxTop, inside ? Math.max(minY, visibleTop + 12) : top),
    ),
    width,
    maxHeight,
    overflowY: "auto" as const,
    visibility:
      width > 0 && maxHeight > 0 ? ("visible" as const) : ("hidden" as const),
  };
}
