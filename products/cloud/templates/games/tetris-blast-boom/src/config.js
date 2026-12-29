export const GRID = 8;
export const TRAY_SIZE = 3;
export const MAX_STEP = 0.05;
export const PALETTE = [
  { light: '#fff39a', mid: '#ffc742', dark: '#cb7417' },
  { light: '#a3fff2', mid: '#30d5cb', dark: '#168478' },
  { light: '#ffc0d7', mid: '#ff609c', dark: '#c23368' },
  { light: '#ddd0ff', mid: '#a689ff', dark: '#6543bd' },
  { light: '#ebffaf', mid: '#9cde54', dark: '#518f2c' },
  { light: '#ffd1a5', mid: '#ff9862', dark: '#c45035' },
  { light: '#c1eaff', mid: '#69b8ff', dark: '#3465c7' },
];

const shape = (...rows) => ({
  width: rows[0].length,
  height: rows.length,
  cells: rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === '#' ? [[x, y]] : [])),
});

export const SHAPES = {
  dot: shape('#'),
  pair: shape('##'),
  tall: shape('#', '#'),
  bar: shape('###'),
  pole: shape('#', '#', '#'),
  elbow: shape('#.', '##'),
  corner: shape('##', '.#'),
  tile: shape('##', '##'),
  tee: shape('###', '.#.'),
  zig: shape('.##', '##.'),
  rail: shape('####'),
  mast: shape('#', '#', '#', '#'),
  slab: shape('###', '###'),
  tower: shape('##', '##', '##'),
  cross: shape('.#.', '###', '.#.'),
  hook: shape('#.', '#.', '##'),
};

// Each plan names a piece and its column and row. Its footprint cuts holes
// into the opening board, and its order supplies the opening three-piece trays.
// A fourth value of false uses space opened by an earlier clear.
export const LEVELS = [
  { name: 'First Spark', rows: [6, 7], columns: [],
    plan: [['pair', 3, 7], ['bar', 1, 6]], accents: [[0, 5], [7, 5]] },
  { name: 'High Tide', rows: [6], columns: [6],
    plan: [['pole', 6, 3], ['bar', 2, 6], ['dot', 6, 6]], accents: [[1, 2], [2, 2], [3, 2]] },
  { name: 'Double Dip', rows: [4, 5, 7], columns: [],
    plan: [['tile', 3, 4], ['rail', 1, 7]], accents: [[0, 3], [0, 2], [7, 6]] },
  { name: 'Crosscurrent', rows: [3, 7], columns: [4],
    plan: [['rail', 0, 7], ['dot', 4, 7, false], ['cross', 3, 2]], accents: [[1, 1], [6, 5], [5, 5]] },
  { name: 'Tight Corners', rows: [1, 5, 6], columns: [6],
    plan: [['bar', 0, 1], ['elbow', 2, 5], ['pole', 6, 2], ['dot', 6, 1, false], ['tall', 6, 5]],
    accents: [[1, 3], [3, 3], [4, 7]] },
  { name: 'Triple Pop', rows: [2, 6], columns: [2, 3],
    plan: [['tower', 2, 0], ['rail', 4, 6], ['pair', 2, 7], ['pair', 2, 2, false], ['tile', 2, 5]],
    accents: [[0, 4], [7, 1], [6, 5]] },
  { name: 'Ripple Effect', rows: [1, 3, 4, 7], columns: [7],
    plan: [['mast', 7, 1], ['pole', 7, 5], ['tee', 3, 3], ['tall', 7, 3, false],
      ['rail', 0, 7], ['dot', 7, 7, false], ['zig', 1, 0], ['dot', 7, 1, false]],
    accents: [[4, 6], [5, 6], [0, 5]] },
  { name: 'Narrow Escape', rows: [1, 4, 5, 6], columns: [0, 1],
    plan: [['tower', 0, 4], ['slab', 4, 4], ['tile', 0, 0], ['tile', 0, 2], ['pair', 0, 7],
      ['bar', 3, 1], ['bar', 2, 6], ['tower', 0, 4, false], ['pair', 0, 1, false]],
    accents: [[7, 7], [5, 0], [6, 2]] },
  { name: 'Blast Circuit', rows: [0, 2, 5, 7], columns: [3, 4],
    plan: [['tile', 3, 0], ['tile', 3, 2], ['bar', 0, 0], ['tile', 3, 4], ['tile', 3, 6],
      ['elbow', 5, 1], ['pair', 3, 0, false], ['bar', 0, 5], ['pair', 3, 2, false],
      ['pair', 3, 5, false], ['bar', 5, 7], ['pair', 3, 7, false]],
    accents: [[7, 1], [0, 4], [1, 4]] },
  { name: 'Grand Finale', rows: [1, 3, 4, 6], columns: [2, 3, 4, 5],
    plan: [['rail', 2, 0], ['rail', 2, 2], ['tile', 0, 3], ['rail', 2, 5],
      ['rail', 2, 7], ['tile', 6, 3], ['slab', 2, 3, false], ['tall', 5, 3, false],
      ['elbow', 0, 0], ['rail', 2, 1, false], ['corner', 6, 6], ['rail', 2, 6, false]],
    accents: [[0, 7], [7, 0]] },
];

export const BONUS_PIECES = ['pair', 'tall', 'bar', 'pole', 'elbow', 'corner', 'tile', 'tee', 'zig'];
export const SCORE = { cell: 10, line: 100, multi: 75, chain: 40 };
