import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';

export type DesignTileMetrics = {
  /** CSS aspect-ratio value applied to the edge-to-edge visual tile. */
  aspectRatio: string;
  /** Relative height / width ratio used by the shortest-column masonry distributor. */
  heightWeight: number;
  /** Native iframe render viewport passed to ScaledPreviewThumb so portrait/editorial templates aren't cropped. */
  viewport: { width: number; height: number };
};

const SCENARIO_METRICS: Readonly<Record<string, DesignTileMetrics>> = {
  document: {
    aspectRatio: '4 / 5',
    heightWeight: 1.25,
    viewport: { width: 820, height: 1025 },
  },
  poster: {
    aspectRatio: '3 / 4',
    heightWeight: 1.333,
    viewport: { width: 840, height: 1120 },
  },
  prototype: {
    aspectRatio: '4 / 3',
    heightWeight: 0.75,
    viewport: { width: 1200, height: 900 },
  },
  'mobile-app': {
    aspectRatio: '4 / 3',
    heightWeight: 0.75,
    viewport: { width: 1080, height: 810 },
  },
  webgl: {
    aspectRatio: '16 / 11',
    heightWeight: 0.6875,
    viewport: { width: 1120, height: 770 },
  },
  deck: {
    aspectRatio: '16 / 10',
    heightWeight: 0.625,
    viewport: { width: 1200, height: 750 },
  },
  'live-artifact': {
    aspectRatio: '16 / 10',
    heightWeight: 0.625,
    viewport: { width: 1200, height: 750 },
  },
  'web-clone': {
    aspectRatio: '16 / 10',
    heightWeight: 0.625,
    viewport: { width: 1200, height: 750 },
  },
};

const DEFAULT_METRICS: DesignTileMetrics = {
  aspectRatio: '16 / 10',
  heightWeight: 0.625,
  viewport: { width: 960, height: 600 },
};

/**
 * Automatically maps each Design Studio resource to its natural visual proportion
 * based on `scenario` (zero editorial ops / zero manual curation needed).
 */
export function designItemMetrics(item: Pick<SuperAgentResourceAttachment, 'kind' | 'scenario'>): DesignTileMetrics {
  if (item.kind !== 'design-template' && item.kind !== 'design-project') {
    return DEFAULT_METRICS;
  }
  if (item.scenario && item.scenario in SCENARIO_METRICS) {
    return SCENARIO_METRICS[item.scenario];
  }
  return DEFAULT_METRICS;
}

/**
 * Keeps the gallery calm and breathable (4 columns on desktop, 3 on compact laptops,
 * 2 on tablet, 1 on narrow panes), while staying well within ScaledPreviewThumb's 16-slot budget.
 */
export function designGalleryColumnCount(containerWidth: number): number {
  if (containerWidth <= 0) return 4;
  if (containerWidth < 540) return 1;
  if (containerWidth < 820) return 2;
  if (containerWidth < 1040) return 3;
  return 4;
}

/**
 * Distributes items into shortest-column balanced masonry columns while preserving natural
 * top-to-bottom, left-to-right scanning order.
 */
export function distributeDesignMasonryColumns<T>(
  items: readonly T[],
  columnCount: number,
  getWeight: (item: T) => number,
): T[][] {
  const safeCount = Math.max(1, columnCount);
  const columns: T[][] = Array.from({ length: safeCount }, () => []);
  const heights = Array.from<number>({ length: safeCount }).fill(0);

  for (const item of items) {
    let shortest = 0;
    for (let i = 1; i < safeCount; i += 1) {
      if (heights[i] < heights[shortest]) shortest = i;
    }
    columns[shortest].push(item);
    heights[shortest] += getWeight(item) + 0.08;
  }
  return columns;
}
