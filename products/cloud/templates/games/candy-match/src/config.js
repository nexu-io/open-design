export const COLUMNS = 7;
export const ROWS = 7;
export const SIZE = COLUMNS * ROWS;

export const CANDIES = [
  { name: 'Strawberry', light: '#ffb2b8', mid: '#ff526e', deep: '#b71d54', rim: '#871944' },
  { name: 'Lemon', light: '#fff6a2', mid: '#ffd13d', deep: '#cf7911', rim: '#a4550e' },
  { name: 'Mint', light: '#bcffd1', mid: '#46dd99', deep: '#098d72', rim: '#09654f' },
  { name: 'Grape', light: '#edc6ff', mid: '#aa70f4', deep: '#6335ba', rim: '#472486' },
  { name: 'Orange', light: '#ffdd9b', mid: '#ff943b', deep: '#d5481c', rim: '#9c321c' },
  { name: 'Blueberry', light: '#b4efff', mid: '#47bdfa', deep: '#1b64c4', rim: '#184588' },
];

export const TIMING = { intro: .55, swap: .15, clear: .22, fall: .30, shuffle: .46 };
export const POINTS = { candy: 100, jelly: 40, booster: 160 };
export const CELL = 46;
export const BOARD_X = (390 - COLUMNS * CELL) / 2;

// A dot is playable, # is water, and digits are layers of jelly.
// Lettered cells define the opening candy. Other cells use the island's seed.
function island(name, moves, seed, rows, targets) {
  return { name, moves, seed, rows, targets };
}

export const LEVELS = [
  island('Sunrise Cove', 16, 118, [
    '.......', '.......', '.A.A...', 'B.A.C..', '.......', '.......', '.......',
  ], [{ kind: 'collect', color: 0, count: 12 }]),
  island('Lemon Lagoon', 17, 245, [
    '#.....#', '.......', '..111..', '..111..', '...1...', '.......', '#.....#',
  ], [{ kind: 'jelly' }]),
  island('Mint Palm Bay', 15, 309, [
    '..#.#..', '.......', '.C.C.C.', '..C.C..', '.......', '.......', '#.....#',
  ], [{ kind: 'score', count: 4800 }]),
  island('Grape Grotto', 20, 467, [
    '##...##', '#..1..#', '..111..', '.11211.', '..111..', '#..1..#', '##...##',
  ], [{ kind: 'jelly' }]),
  island('Orange Atoll', 18, 531, [
    '#.....#', '..E.E..', '...E...', '...#...', '...E...', '..E.E..', '#.....#',
  ], [{ kind: 'collect', color: 4, count: 18 }, { kind: 'collect', color: 1, count: 12 }]),
  island('Blueberry Reef', 19, 629, [
    '.......', '.1...1.', '..#.#..', '11.2.11', '..#.#..', '.1...1.', '.......',
  ], [{ kind: 'jelly' }, { kind: 'score', count: 5800 }]),
  island('Sugar Sandbar', 17, 724, [
    '..###..', '...#...', '.......', '.BABAB.', '.......', '...#...', '..###..',
  ], [{ kind: 'score', count: 7000 }]),
  island('Taffy Tides', 21, 818, [
    '#..1..#', '..121..', '.1.#.1.', '12...21', '.1.#.1.', '..121..', '#..1..#',
  ], [{ kind: 'jelly' }]),
  island('Coral Confections', 20, 934, [
    '.......', '..F.F..', '#..F..#', '##...##', '#..D..#', '..D.D..', '.......',
  ], [{ kind: 'collect', color: 3, count: 18 }, { kind: 'collect', color: 5, count: 18 }]),
  island('Sherbet Shoals', 22, 1017, [
    '##...##', '#.111.#', '..2.2..', '.1.#.1.', '..2.2..', '#.111.#', '##...##',
  ], [{ kind: 'jelly' }, { kind: 'collect', color: 2, count: 14 }]),
  island('Rainbow Reach', 20, 1142, [
    '..#.#..', '.AB.BA.', '.......', '....C..', '.......', '.BA.AB.', '..#.#..',
  ], [{ kind: 'score', count: 9700 }, { kind: 'collect', color: 0, count: 15 }]),
  island('Sugarcrown Isle', 25, 1275, [
    '#..2..#', '..121..', '.2...2.', '12.#.21', '.2...2.', '..121..', '#..2..#',
  ], [{ kind: 'jelly' }, { kind: 'score', count: 12000 }]),
];

export function goalsFor(level) {
  return level.targets.map(goal => ({
    ...goal,
    count: goal.kind === 'jelly'
      ? level.rows.join('').split('').reduce((sum, cell) => sum + (Number(cell) || 0), 0)
      : goal.count,
  }));
}
