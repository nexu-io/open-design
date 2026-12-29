export interface QuickConnectPositionInput {
  anchorScreenX: number;
  anchorScreenY: number;
  stageWidth: number;
  stageHeight: number;
  direction: 'downstream' | 'upstream';
  origin: 'port-click' | 'drag-blank';
  menuWidth?: number;
  menuHeight?: number;
  margin?: number;
  portGap?: number;
}

export interface QuickConnectPositionResult {
  left: number;
  top: number;
  maxWidth: number;
  maxHeight: number;
  flippedHorizontal: boolean;
}

export interface SpawnPickerPositionInput {
  anchorScreenX: number;
  anchorScreenY: number;
  stageWidth: number;
  stageHeight: number;
  menuWidth?: number;
  menuHeight?: number;
  margin?: number;
}

export interface SpawnPickerPositionResult {
  left: number;
  top: number;
  maxWidth: number;
  maxHeight: number;
}

/**
 * Computes stage-relative coordinates and max bounds for QuickConnectMenu so it:
 * 1. Never clips past right/left/top/bottom stage edges (even on short/narrow viewports),
 * 2. Flips cleanly to the opposite side of a '+' port when near the right/left edge
 *    so it does not cover the port handle,
 * 3. Uses actual/estimated menu height so short 2-item menus stay anchored beside the port.
 */
export function computeQuickConnectPosition(
  input: QuickConnectPositionInput,
): QuickConnectPositionResult {
  const margin = input.margin ?? 12;
  const portGap = input.portGap ?? 14;
  const stageWidth = Math.max(200, Math.floor(input.stageWidth));
  const stageHeight = Math.max(144, Math.floor(input.stageHeight));

  const maxWidth = Math.max(180, Math.floor(stageWidth - margin * 2));
  const maxHeight = Math.max(120, Math.min(328, Math.floor(stageHeight - margin * 2)));
  const effectiveWidth = Math.min(Math.max(1, Math.ceil(input.menuWidth ?? 256)), maxWidth);
  const effectiveHeight = Math.min(
    Math.max(1, Math.ceil(input.menuHeight ?? maxHeight)),
    maxHeight,
  );

  const maxLeft = Math.max(margin, stageWidth - margin - effectiveWidth);
  let left: number;
  let flippedHorizontal = false;

  if (input.origin === 'port-click') {
    if (input.direction === 'downstream') {
      const rightCandidate = input.anchorScreenX + portGap;
      if (rightCandidate + effectiveWidth <= stageWidth - margin) {
        left = Math.max(margin, rightCandidate);
      } else {
        flippedHorizontal = true;
        const leftCandidate = input.anchorScreenX - portGap - effectiveWidth;
        left = Math.min(Math.max(margin, leftCandidate), maxLeft);
      }
    } else {
      const leftCandidate = input.anchorScreenX - portGap - effectiveWidth;
      if (leftCandidate >= margin) {
        left = Math.min(leftCandidate, maxLeft);
      } else {
        flippedHorizontal = true;
        const rightCandidate = input.anchorScreenX + portGap;
        left = Math.min(Math.max(margin, rightCandidate), maxLeft);
      }
    }
  } else {
    const rawLeft =
      input.direction === 'upstream'
        ? input.anchorScreenX - effectiveWidth
        : input.anchorScreenX;
    left = Math.min(Math.max(margin, rawLeft), maxLeft);
  }

  const rawTop = input.origin === 'port-click' ? input.anchorScreenY - 24 : input.anchorScreenY;
  const maxTop = Math.max(margin, stageHeight - margin - effectiveHeight);
  const top = Math.min(Math.max(margin, rawTop), maxTop);

  return {
    left: Math.round(left),
    top: Math.round(top),
    maxWidth,
    maxHeight,
    flippedHorizontal,
  };
}

export function computeSpawnPickerPosition(
  input: SpawnPickerPositionInput,
): SpawnPickerPositionResult {
  const margin = input.margin ?? 12;
  const stageWidth = Math.max(200, Math.floor(input.stageWidth));
  const stageHeight = Math.max(144, Math.floor(input.stageHeight));

  const maxWidth = Math.max(160, Math.floor(stageWidth - margin * 2));
  const maxHeight = Math.max(120, Math.min(360, Math.floor(stageHeight - margin * 2)));
  const effectiveWidth = Math.min(Math.max(1, Math.ceil(input.menuWidth ?? 220)), maxWidth);
  const effectiveHeight = Math.min(
    Math.max(1, Math.ceil(input.menuHeight ?? maxHeight)),
    maxHeight,
  );

  const maxLeft = Math.max(margin, stageWidth - margin - effectiveWidth);
  const maxTop = Math.max(margin, stageHeight - margin - effectiveHeight);

  return {
    left: Math.round(Math.min(Math.max(margin, input.anchorScreenX), maxLeft)),
    top: Math.round(Math.min(Math.max(margin, input.anchorScreenY), maxTop)),
    maxWidth,
    maxHeight,
  };
}
