import type { GameCard } from '../../../../shared/game-contract';

function getCoverAspectRatio(game: GameCard) {
  return game.orientation === 'portrait' ? 3 / 4 : 16 / 9;
}

export interface MasonryColumnEntry {
  readonly game: GameCard;
  readonly index: number;
  readonly aspectRatio: number;
  readonly top: number;
  readonly height: number;
  readonly bottom: number;
}

export interface MasonryColumnLayout {
  readonly entries: readonly MasonryColumnEntry[];
  readonly totalHeight: number;
}

export interface MasonryLayout {
  readonly count: number;
  readonly columnWidth: number;
  readonly columns: readonly MasonryColumnLayout[];
  readonly totalHeight: number;
}

export interface MasonryColumnWindow {
  readonly indices: readonly number[];
  readonly paddingTop: number;
  readonly paddingBottom: number;
}

/** Places each cover in the shortest column using its declared game orientation (or a uniform aspect ratio) and exact geometry. */
export function computeMasonryLayout(
  games: readonly GameCard[],
  width: number,
  minColumn: number,
  gap: number,
  fixedAspectRatio?: number,
  extraCardHeight = 0,
): MasonryLayout {
  const count = Math.max(1, Math.floor(((width || minColumn * 2) + gap) / (minColumn + gap)));
  const columnWidth = width > 0 ? (width - gap * (count - 1)) / count : minColumn;
  const lists: MasonryColumnEntry[][] = Array.from({ length: count }, () => []);
  const nextTops = Array(count).fill(0) as number[];

  for (let index = 0; index < games.length; index += 1) {
    const game = games[index];
    let shortest = 0;
    for (let c = 1; c < count; c += 1) {
      if (nextTops[c] < nextTops[shortest]) shortest = c;
    }
    const aspectRatio = fixedAspectRatio ?? getCoverAspectRatio(game);
    const height = columnWidth / aspectRatio + extraCardHeight;
    const top = nextTops[shortest];
    const bottom = top + height;
    lists[shortest].push({ game, index, aspectRatio, top, height, bottom });
    nextTops[shortest] = bottom + gap;
  }

  let totalHeight = 0;
  const columns: MasonryColumnLayout[] = lists.map(entries => {
    const colHeight = entries.length > 0 ? entries[entries.length - 1].bottom : 0;
    if (colHeight > totalHeight) totalHeight = colHeight;
    return { entries, totalHeight: colHeight };
  });

  return { count, columnWidth, columns, totalHeight };
}

function visibleRange(entries: readonly MasonryColumnEntry[], windowTop: number, windowBottom: number) {
  const n = entries.length;
  // First index whose bottom >= windowTop.
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (entries[mid].bottom < windowTop) lo = mid + 1;
    else hi = mid;
  }
  const startIdx = lo;

  // Last index whose top <= windowBottom.
  lo = startIdx;
  hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (entries[mid].top <= windowBottom) lo = mid + 1;
    else hi = mid;
  }
  const endIdx = lo - 1;
  return { startIdx, endIdx };
}

/** Binary-searches the column slice intersecting `[windowTop, windowBottom]` and merges any pinned indices (focus/hover). */
export function computeColumnWindow(
  column: MasonryColumnLayout,
  windowTop: number,
  windowBottom: number,
  pinnedIndices?: readonly number[],
): MasonryColumnWindow {
  const { entries, totalHeight } = column;
  const n = entries.length;
  if (n === 0) {
    return { indices: [], paddingTop: 0, paddingBottom: 0 };
  }

  const { startIdx, endIdx } = visibleRange(entries, windowTop, windowBottom);

  const indexSet = new Set<number>();
  for (let i = startIdx; i <= endIdx; i += 1) indexSet.add(i);
  if (pinnedIndices && pinnedIndices.length > 0) {
    for (const idx of pinnedIndices) {
      if (idx >= 0 && idx < n) indexSet.add(idx);
    }
  }

  if (indexSet.size === 0) {
    return { indices: [], paddingTop: totalHeight, paddingBottom: 0 };
  }

  const indices = [...indexSet].sort((a, b) => a - b);
  const first = entries[indices[0]];
  const last = entries[indices[indices.length - 1]];
  return {
    indices,
    paddingTop: first.top,
    paddingBottom: Math.max(0, totalHeight - last.bottom),
  };
}

function masonryOverscan(viewportHeight: number): { above: number; below: number } {
  return {
    above: Math.max(320, Math.round(viewportHeight * 0.5)),
    below: Math.max(480, Math.round(viewportHeight * 0.75)),
  };
}

export function readWindowBounds(
  scrollTop: number,
  scrollMargin: number,
  viewportHeight: number,
  totalHeight: number,
): { windowTop: number; windowBottom: number } {
  // Clamp against shrunk list height so a filter reset before the next scroll event never renders an empty frame.
  const maxScrollTop = Math.max(0, scrollMargin + totalHeight - viewportHeight);
  const effectiveScrollTop = Math.min(Math.max(0, scrollTop), maxScrollTop);
  const localTop = effectiveScrollTop - scrollMargin;
  const localBottom = localTop + viewportHeight;
  const { above, below } = masonryOverscan(viewportHeight);
  return {
    windowTop: localTop - above,
    windowBottom: localBottom + below,
  };
}

export function rangeSignature(
  columns: readonly MasonryColumnLayout[],
  windowTop: number,
  windowBottom: number,
): string {
  let sig = '';
  for (let c = 0; c < columns.length; c += 1) {
    const entries = columns[c].entries;
    const n = entries.length;
    if (n === 0) {
      sig += `${c}:;`;
      continue;
    }
    const { startIdx, endIdx } = visibleRange(entries, windowTop, windowBottom);
    sig += `${c}:${startIdx}-${endIdx};`;
  }
  return sig;
}
