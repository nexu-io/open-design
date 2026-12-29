export const VIEW = { width: 390, height: 694, maxDelta: 0.05 };
export const BED = { x: 24, y: 239, columns: 4, rows: 4, size: 78, gap: 10 };
export const RULES = { mergePoints: 35, harvestPoints: 100, comboPoints: 25, maxCombo: 5 };

// Petal colors run from the lit edge to the shaded base.
export const FLOWERS = [
  { name: 'Dawn Daisy', light: '#fff7cf', mid: '#ffd478', dark: '#d28337', center: '#df822e', petals: 8, width: 0.53 },
  { name: 'Blush Poppy', light: '#ffdecb', mid: '#f28c87', dark: '#b24362', center: '#fbd489', petals: 5, width: 0.84 },
  { name: 'Lilac Aster', light: '#f9e6ff', mid: '#b793e7', dark: '#65448c', center: '#ffd996', petals: 10, width: 0.40 },
  { name: 'Moon Orchid', light: '#d8fff1', mid: '#72ceb0', dark: '#2b8d83', center: '#ffe3a6', petals: 6, width: 0.61 },
  { name: 'Sun Crown', light: '#fff8ba', mid: '#ffc259', dark: '#d16c57', center: '#f9f0aa', petals: 12, width: 0.45 },
];

export const GARDEN = {
  twilight: '#0d2a22',
  boardTop: '#365a45',
  boardBottom: '#1e392e',
  plotRim: '#b28361',
  plotShade: '#634035',
  soilTop: '#664539',
  soilBottom: '#452e27',
  gold: '#ffe3a2',
  ink: '#fff4d8',
};

// A–E are mature blooms. Lowercase letters are buds, o is a seed, # is stone.
export const LEVELS = [
  { name: 'First Light',  turns: 13, bouquets: 3, rare: 2, rows: ['....', '.AA.', '.ao.', '....'] },
  { name: 'Honey Lane',   turns: 11, bouquets: 4, rare: 2, rows: ['a..A', '.AA.', 'o.#.', '..a.'] },
  { name: 'Rose Arbor',   turns: 12, bouquets: 4, rare: 3, rows: ['AAB.', '.#b.', 'a.A.', '..o.'] },
  { name: 'Rain Hollow',  turns: 14, bouquets: 5, rare: 3, rows: ['o.Aa', '.BA#', '..B.', 'a#o.'] },
  { name: 'Lilac Walk',   turns: 12, bouquets: 5, rare: 4, rows: ['CBb.', '.#Ao', '.a..', '.AA.'] },
  { name: 'Fern Gate',    turns: 13, bouquets: 6, rare: 4, rows: ['a.BB', '#.C#', 'A.c.', '.oAA'] },
  { name: 'Moon Terrace', turns: 13, bouquets: 6, rare: 4, rows: ['.a#A', 'Bc.A', 'BC#o', 'a..A'] },
  { name: 'Glass House',  turns: 13, bouquets: 6, rare: 5, rows: ['DCB#', '.BbA', 'a#Ao', 'AA..'] },
  { name: 'Star Orchard', turns: 15, bouquets: 7, rare: 5, rows: ['a.BA', 'dCB#', 'AABo', '.aA.'] },
  { name: 'Sun Court',    turns: 16, bouquets: 8, rare: 5, rows: ['.DBA', '#BBA', 'BBa#', 'aAaA'] },
];

export function plotPosition(index) {
  const stride = BED.size + BED.gap;
  return { x: BED.x + index % BED.columns * stride, y: BED.y + Math.floor(index / BED.columns) * stride };
}
