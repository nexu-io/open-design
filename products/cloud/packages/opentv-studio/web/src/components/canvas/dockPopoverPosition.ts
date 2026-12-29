export type DockPopoverAlign = 'start' | 'end';
export type DockPopoverPlacement = 'top' | 'bottom';

interface Bounds {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface DockPopoverRect extends Bounds {
  width: number;
  height: number;
}

export interface DockPopoverLayoutInput {
  triggerRect: DockPopoverRect;
  popoverSize: { width: number; height: number };
  viewport: { width: number; height: number };
  bounds?: Bounds;
  nodeActions?: Bounds;
  align: DockPopoverAlign;
  preferredPlacement?: DockPopoverPlacement;
  gap?: number;
  margin?: number;
  preferredMaxHeight?: number;
}

export interface DockPopoverLayoutResult {
  placement: DockPopoverPlacement;
  left: number;
  top?: number;
  bottom?: number;
  maxWidth: number;
  maxHeight: number;
}

function availableSpace(start: number, end: number, actions: Bounds | undefined, gap: number) {
  if (actions && actions.top - gap < end && actions.bottom + gap > start) {
    const before = Math.floor(actions.top - gap);
    const after = Math.ceil(actions.bottom + gap);
    if (before - start > end - after) end = before;
    else start = after;
  }
  return { start, end, height: Math.max(0, end - start) };
}

/**
 * Computes fixed viewport coordinates for a NodeParamDock popover so it never
 * clips against ancestor overflow containers or any viewport edge.
 * Prefers opening above the trigger (matching the dock design), flips below
 * when space above is insufficient and space below is larger, and clamps both
 * horizontal bounds and max-height to fit cleanly inside the viewport.
 */
export function computeDockPopoverLayout(
  input: DockPopoverLayoutInput,
): DockPopoverLayoutResult {
  const gap = input.gap ?? 8;
  const margin = input.margin ?? 12;
  const { width: viewportWidth, height: viewportHeight } = input.viewport;
  const bounds = input.bounds ?? { left: 0, top: 0, right: viewportWidth, bottom: viewportHeight };
  const minLeft = Math.ceil(Math.max(0, bounds.left) + margin);
  const maxRight = Math.floor(Math.min(viewportWidth, bounds.right) - margin);
  const minTop = Math.ceil(Math.max(0, bounds.top) + margin);
  const maxBottom = Math.floor(Math.min(viewportHeight, bounds.bottom) - margin);
  const maxWidth = Math.max(0, maxRight - minLeft);
  const preferredMaxHeight =
    input.preferredMaxHeight ??
    Math.max(140, Math.min(360, Math.floor(viewportHeight * 0.54)));

  const effectiveWidth = Math.min(Math.max(1, input.popoverSize.width), maxWidth);
  const rawLeft =
    input.align === 'end'
      ? input.triggerRect.right - effectiveWidth
      : input.triggerRect.left;
  const left = Math.round(Math.max(minLeft, Math.min(rawLeft, maxRight - effectiveWidth)));
  const actions = input.nodeActions;
  const obstacle = actions && actions.right > left && actions.left < left + effectiveWidth
    ? actions : undefined;
  const aboveEnd = Math.min(maxBottom, Math.floor(input.triggerRect.top - gap));
  const belowStart = Math.max(minTop, Math.ceil(input.triggerRect.bottom + gap));
  const above = availableSpace(minTop, aboveEnd, obstacle, gap);
  const below = availableSpace(belowStart, maxBottom, obstacle, gap);
  const desiredHeight = Math.min(
    Math.max(1, Math.ceil(input.popoverSize.height)),
    preferredMaxHeight,
  );

  // Stay on 'bottom' once flipped while still comfortably fitting below so dynamic
  // height changes (e.g. typing in model search) do not jump back and forth.
  const keepBottom =
    input.preferredPlacement === 'bottom' &&
    (below.height >= desiredHeight || below.height >= above.height);
  const shouldFlipBottom =
    keepBottom || (above.height < desiredHeight && below.height > above.height);

  const side = shouldFlipBottom ? below : above;
  const minimumHeight = 60;
  const cramped = side.height < minimumHeight;
  const space = cramped ? availableSpace(minTop, maxBottom, obstacle, gap) : side;
  const maxHeight = Math.min(preferredMaxHeight, space.height, cramped ? minimumHeight : side.height);
  const top = Math.min(space.end - maxHeight, Math.max(space.start, belowStart));
  const bottom = Math.max(space.start + maxHeight, Math.min(space.end, aboveEnd));
  return {
    placement: shouldFlipBottom ? 'bottom' : 'top',
    left,
    ...(shouldFlipBottom ? { top } : { bottom: viewportHeight - bottom }),
    maxWidth,
    maxHeight,
  };
}
