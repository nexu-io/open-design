export const DIRECTIONS = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

export const CATS = {
  A: { name: 'Mochi', light: '#ffe19d', base: '#f6aa55', dark: '#b6503f', ink: '#612e44', marks: 1 },
  B: { name: 'Mint', light: '#c2ffe5', base: '#63d9b4', dark: '#27887f', ink: '#214b5e', marks: 2 },
  C: { name: 'Plum', light: '#e7d7ff', base: '#af90ee', dark: '#7151aa', ink: '#472b69', marks: 3 },
  D: { name: 'Berry', light: '#ffd3e3', base: '#f491b7', dark: '#b95086', ink: '#692d5a', marks: 4 },
  E: { name: 'Bluebell', light: '#d1f3ff', base: '#7dcaef', dark: '#3d78b3', ink: '#2a4472', marks: 5 },
  F: { name: 'Pip', light: '#f2f9b9', base: '#bddb70', dark: '#708941', ink: '#465030', marks: 6 },
};

export const RULES = {
  pointsPerCat: 100,
  chainBonus: 50,
  finishBonus: 300,
  dragThreshold: 0.24,
  maxFrameSeconds: 0.05,
};

// Each letter is one rigid cat. # is a wall, and . is a free cell.
// Gates are [cat, outward direction, zero-based offset, width].
const layouts = [
  ['First Purr', 4, [
    '....',
    'AA..',
    '..B.',
    '..B.',
    '....',
  ], [['A', 'right', 1, 1], ['B', 'down', 2, 1]]],
  ['Window Seat', 6, [
    '.....',
    'AA.B.',
    '...B.',
    '..CC.',
    '.....',
  ], [['A', 'right', 1, 1], ['B', 'down', 3, 1], ['C', 'left', 3, 1]]],
  ['Tea for Three', 8, [
    '.#...',
    'AA.B.',
    'A..B.',
    '..CC.',
    '...#.',
    '.....',
  ], [['A', 'right', 0, 2], ['B', 'down', 4, 1], ['C', 'up', 2, 2]]],
  ['Cushion Fort', 10, [
    '......',
    '.AA#..',
    '.A..BB',
    '...DD.',
    '.CC.D.',
    '.#....',
  ], [['A', 'down', 2, 2], ['B', 'left', 1, 1], ['C', 'up', 0, 2], ['D', 'right', 3, 2]]],
  ['Moon Garden', 17, [
    '...#...',
    'AAB...E',
    'A.B..EE',
    '..#....',
    'CC.DD..',
    'C..D.FF',
    '.......',
  ], [['A', 'down', 3, 2], ['B', 'right', 1, 2], ['C', 'up', 1, 2], ['D', 'left', 5, 2], ['E', 'up', 5, 2], ['F', 'right', 0, 1]]],
  ['Yarn Basket', 16, [
    '......',
    '.AAA..',
    '.#..B.',
    '.CC.B.',
    '.C..DD',
    '....#.',
  ], [['A', 'down', 0, 3], ['B', 'up', 2, 1], ['C', 'right', 1, 2], ['D', 'left', 4, 1]]],
  ['After Hours', 18, [
    '......',
    'AA.#E.',
    '.A..EE',
    '..BB..',
    'C.B#..',
    'CC..DD',
    '......',
  ], [['A', 'down', 1, 2], ['B', 'up', 0, 2], ['C', 'right', 4, 2], ['D', 'up', 4, 2], ['E', 'left', 2, 2]]],
  ['Night Market', 23, [
    '.......',
    '.AAB..#',
    '..AB.EE',
    '.#...E.',
    'CC.DDD.',
    '.C...F.',
    '.......',
  ], [['A', 'left', 4, 2], ['B', 'down', 3, 1], ['C', 'up', 3, 2], ['D', 'up', 0, 3], ['E', 'down', 4, 2], ['F', 'right', 2, 1]]],
  ['The Last Light', 27, [
    '....#..',
    'AA.EE..',
    '.A.E.#.',
    'BB...FF',
    'B.#..F.',
    '..CCDD.',
    '...CDD.',
    '.......',
  ], [['A', 'down', 4, 2], ['B', 'right', 3, 2], ['C', 'up', 1, 2], ['D', 'left', 2, 2], ['E', 'down', 0, 2], ['F', 'right', 5, 2]]],
  ['Star Crossing', 28, [
    '.......',
    '.AA#EE.',
    '.A...E.',
    '.BB.FF.',
    '..B.#F.',
    'CC.DDD.',
    'C......',
  ], [['A', 'right', 3, 2], ['B', 'down', 4, 2], ['C', 'up', 4, 2], ['D', 'up', 0, 3], ['E', 'left', 2, 2], ['F', 'down', 1, 2]]],
];

export const LEVELS = layouts.map(([name, limit, rows, exits]) => {
  const walls = [];
  const groups = {};
  rows.forEach((row, y) => [...row].forEach((tile, x) => {
    if (tile === '#') walls.push([x, y]);
    else if (tile !== '.') (groups[tile] ??= []).push([x, y]);
  }));
  const pieces = Object.entries(groups).sort().map(([id, cells]) => {
    const x = Math.min(...cells.map(cell => cell[0]));
    const y = Math.min(...cells.map(cell => cell[1]));
    return { id, x, y, cells: cells.map(([cx, cy]) => [cx - x, cy - y]) };
  });
  const gates = exits.map(([id, direction, offset, width]) => ({ id, direction, offset, width }));
  return { name, limit, cols: rows[0].length, rows: rows.length, walls, pieces, gates };
});
