import type { AspectRatio, AssetRef } from './types.ts';

export interface MediaDimensions {
  width: number;
  height: number;
}

export interface MediaStageLayout {
  width: number;
  cssAspect: string;
  mediaWidth?: number;
  mediaHeight?: number;
}

const WIDTH_ANCHORS: ReadonlyArray<readonly [ratio: number, width: number]> = [
  [9 / 16, 236],
  [3 / 4, 256],
  [1, 280],
  [4 / 3, 312],
  [16 / 9, 344],
];

const MIN_EXTREME_PORTRAIT_WIDTH = 160;
const MIN_PORTRAIT_WIDTH = 216;
const MAX_LANDSCAPE_WIDTH = 368;
const MAX_PORTRAIT_STAGE_HEIGHT = 560;

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function getMediaNodeDimensions(aspectRatio?: AspectRatio): { width: number; cssAspect: string } {
  switch (aspectRatio) {
    case '21:9':
      return { width: 368, cssAspect: '21 / 9' };
    case '2.39:1':
      return { width: MAX_LANDSCAPE_WIDTH, cssAspect: '2.39 / 1' };
    case '16:9':
      return { width: 344, cssAspect: '16 / 9' };
    case '3:2':
      return { width: 328, cssAspect: '3 / 2' };
    case '4:3':
      return { width: 312, cssAspect: '4 / 3' };
    case '1:1':
      return { width: 280, cssAspect: '1 / 1' };
    case '3:4':
      return { width: 256, cssAspect: '3 / 4' };
    case '2:3':
      return { width: 248, cssAspect: '2 / 3' };
    case '9:16':
      return { width: 236, cssAspect: '9 / 16' };
    default:
      return { width: 288, cssAspect: '16 / 10' };
  }
}

export function getNodeWidthForAspect(width: number, height: number): number {
  if (!isPositiveFinite(width) || !isPositiveFinite(height)) {
    return getMediaNodeDimensions().width;
  }
  const ratio = width / height;
  const first = WIDTH_ANCHORS[0]!;
  const last = WIDTH_ANCHORS[WIDTH_ANCHORS.length - 1]!;

  let resolved: number;
  if (ratio <= first[0]) {
    resolved = Math.max(
      MIN_PORTRAIT_WIDTH,
      Math.round(first[1] - (first[0] - ratio) * 110),
    );
  } else if (ratio >= last[0]) {
    resolved = Math.min(
      MAX_LANDSCAPE_WIDTH,
      Math.round(last[1] + (ratio - last[0]) * 36),
    );
  } else {
    resolved = first[1];
    for (let i = 0; i < WIDTH_ANCHORS.length - 1; i += 1) {
      const [r0, w0] = WIDTH_ANCHORS[i]!;
      const [r1, w1] = WIDTH_ANCHORS[i + 1]!;
      if (ratio >= r0 && ratio <= r1) {
        const t = (ratio - r0) / (r1 - r0);
        resolved = Math.round(w0 + t * (w1 - w0));
        break;
      }
    }
  }

  // Floor extreme vertical strips at usable node chrome width; resolveMediaStageLayout clamps
  // their cssAspect to MIN_EXTREME_PORTRAIT_WIDTH / MAX_PORTRAIT_STAGE_HEIGHT so canvas height stays bounded.
  if (resolved / ratio > MAX_PORTRAIT_STAGE_HEIGHT) {
    resolved = Math.max(
      MIN_EXTREME_PORTRAIT_WIDTH,
      Math.round(MAX_PORTRAIT_STAGE_HEIGHT * ratio),
    );
  }
  return resolved;
}

export function resolveMediaStageLayout(opts: {
  aspectRatio?: AspectRatio;
  asset?: Pick<AssetRef, 'width' | 'height'> | null;
  natural?: MediaDimensions | null;
  minWidth?: number;
}): MediaStageLayout {
  const naturalDims =
    opts.natural && isPositiveFinite(opts.natural.width) && isPositiveFinite(opts.natural.height)
      ? opts.natural
      : null;
  const assetDims =
    opts.asset && isPositiveFinite(opts.asset.width) && isPositiveFinite(opts.asset.height)
      ? { width: opts.asset.width, height: opts.asset.height }
      : null;

  const effective = naturalDims ?? assetDims;
  if (effective) {
    const rawWidth = getNodeWidthForAspect(effective.width, effective.height);
    const width = opts.minWidth ? Math.max(rawWidth, opts.minWidth) : rawWidth;
    const ratio = effective.width / effective.height;
    const mapToBoundedStage =
      ratio < MIN_EXTREME_PORTRAIT_WIDTH / MAX_PORTRAIT_STAGE_HEIGHT &&
      width / ratio > MAX_PORTRAIT_STAGE_HEIGHT;
    return {
      width,
      cssAspect: mapToBoundedStage
        ? `${MIN_EXTREME_PORTRAIT_WIDTH} / ${MAX_PORTRAIT_STAGE_HEIGHT}`
        : `${effective.width} / ${effective.height}`,
      mediaWidth: effective.width,
      mediaHeight: effective.height,
    };
  }

  const fallback = getMediaNodeDimensions(opts.aspectRatio);
  return {
    width: opts.minWidth ? Math.max(fallback.width, opts.minWidth) : fallback.width,
    cssAspect: fallback.cssAspect,
  };
}

export function getEmptyMediaNodeLayout(nodeType: 'image' | 'video'): MediaStageLayout {
  if (nodeType === 'image') {
    return { width: 420, cssAspect: '16 / 10' };
  }
  return { width: 320, cssAspect: '1 / 1' };
}
