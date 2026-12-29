export const FIELD = { width: 390, height: 694, cols: 7, rows: 7, x: 31, y: 141, cell: 47 };
export const RULES = { stepTime: 0.075, fillTime: 1.45, dryTime: 0.65, maxDt: 0.05 };
export const PALETTE = {
  deep: '#061b22', ink: '#0b2830', mint: '#a2f9df', water: '#4ae9ec',
  foam: '#e7fffa', sand: '#f2be77', copper: '#db9051', spill: '#ff775e', brine: '#c59be9',
};
export const DIRS = [
  { dx: 0, dy: -1, bit: 1, back: 4 }, { dx: 1, dy: 0, bit: 2, back: 8 },
  { dx: 0, dy: 1, bit: 4, back: 1 }, { dx: -1, dy: 0, bit: 8, back: 2 },
];

// Each pair is a zero-based column and row. Routes follow adjacent cells from inlet to tub.
// Sand and clockwise offsets mark cells on that route. Spare sand creates alternate branches.
export const STAGES = [
  {
    name: 'First Run', tip: 'Swipe across the sand to join the inlet to the tub.',
    route: '30 31 32 33 34 35 36', sand: '31 32 33 34 35', spare: '22 42 23 43 24 44',
    drains: '', brine: '', turns: {}, par: 5,
  },
  {
    name: 'Quarter Turn', tip: 'Tap each brass pipe until its ends line up.',
    route: '20 21 22 32 42 43 44 45 46', sand: '43 44 45', spare: '12 13 33 53 34 54',
    drains: '', brine: '', turns: { 21: 1, 22: 3, 32: 1, 42: 3 }, par: 7,
  },
  {
    name: 'Side Drain', tip: 'Leave sand between the open channel and the red drain.',
    route: '10 11 12 22 32 33 34 44 45 46', sand: '11 22 33 44 45', spare: '01 02 23 43 55',
    drains: '03 53', brine: '', turns: { 12: 3, 32: 2, 34: 3 }, par: 9,
  },
  {
    name: 'Copper Bend', tip: 'Turn the corners, then dig a path to the tub.',
    route: '50 51 41 31 32 33 23 22 12 13 14 24 25 26', sand: '41 32 22 13 25',
    spare: '52 42 43 34 35 04 05', drains: '53 06', brine: '', turns: { 51: 2, 31: 3, 33: 3, 23: 2, 12: 1, 14: 3, 24: 3 }, par: 16,
  },
  {
    name: 'Brine Pocket', tip: 'Keep the purple brine pocket out of the water line.',
    route: '20 21 31 41 42 52 53 54 44 34 35 36', sand: '31 52 53 44 35',
    spare: '11 12 22 43 33 64 65', drains: '66', brine: '23 02',
    turns: { 21: 3, 41: 2, 42: 3, 54: 1, 34: 2 }, par: 14,
  },
  {
    name: 'Filter Maze', tip: 'Use the brass pipe mouths to cross between sand pockets.',
    route: '40 41 42 32 22 12 13 23 24 34 44 45 46', sand: '41 32 22 13 34 45',
    spare: '51 52 31 21 14 15 35 55', drains: '53 05', brine: '20 25',
    turns: { 42: 1, 12: 2, 23: 3, 24: 2, 44: 3 }, par: 16,
  },
  {
    name: 'Double Back', tip: 'The safe line doubles back before reaching the tub.',
    route: '10 11 21 31 41 42 43 33 23 13 14 15 25 35 36', sand: '21 31 42 33 14 25',
    spare: '02 12 22 32 52 34 24 04 45', drains: '03 55', brine: '53 44',
    turns: { 11: 2, 41: 2, 43: 1, 23: 1, 13: 3, 15: 3, 35: 2 }, par: 18,
  },
  {
    name: 'Split Basin', tip: 'Seal the side branches by leaving the extra sand in place.',
    route: '30 31 21 11 12 13 23 33 34 44 54 55 56', sand: '21 12 23 34 44 55',
    spare: '01 02 22 32 42 43 24 45 64', drains: '03 46', brine: '41 63',
    turns: { 31: 2, 11: 1, 13: 2, 33: 3, 54: 1 }, par: 17,
  },
  {
    name: 'Pressure Works', tip: 'Follow the line across the board and around both drains.',
    route: '50 51 52 42 32 31 21 11 12 13 23 24 34 44 45 46', sand: '51 42 21 12 24 34 45',
    spare: '61 41 62 53 43 22 03 14 35 55', drains: '63 05', brine: '40 15 56',
    turns: { 52: 2, 32: 3, 31: 2, 11: 1, 13: 3, 23: 2, 44: 1 }, par: 21,
  },
  {
    name: 'The Grand Soak', tip: 'Trace the whole route before releasing the water.',
    route: '20 21 31 41 51 52 53 43 33 23 22 12 02 03 04 14 24 34 35 36',
    sand: '21 31 51 52 43 33 22 03 14 35', spare: '11 01 32 42 62 54 44 13 05 25 45',
    drains: '64 06', brine: '40 60 16 46',
    turns: { 41: 1, 53: 2, 23: 1, 12: 1, '02': 2, '04': 3, 24: 1, 34: 2 }, par: 25,
  },
];

export const rotateMask = mask => ((mask << 1) & 15) | (mask >> 3);
export const coords = id => [id % FIELD.cols, Math.floor(id / FIELD.cols)];
export const cellId = (x, y) => Number.isInteger(x) && Number.isInteger(y)
  && x >= 0 && x < FIELD.cols && y >= 0 && y < FIELD.rows ? y * FIELD.cols + x : -1;

const parse = text => text.trim() ? text.trim().split(/\s+/) : [];
const readCell = text => cellId(Number(text[0]), Number(text[1]));

export function buildBoard(stage) {
  const board = Array.from({ length: FIELD.cols * FIELD.rows }, () => ({ kind: 'rock', mask: 0 }));
  const route = parse(stage.route);
  const sand = new Set(parse(stage.sand));
  for (const [field, kind] of [['spare', 'sand'], ['drains', 'drain'], ['brine', 'brine']]) {
    for (const label of parse(stage[field])) board[readCell(label)] = { kind, mask: kind === 'sand' ? 0 : 15 };
  }
  route.forEach((label, i) => {
    const id = readCell(label);
    const [x, y] = coords(id);
    const target = [route[i - 1], route[i + 1]].filter(Boolean).reduce((mask, neighbor) => {
      const [nx, ny] = coords(readCell(neighbor));
      return mask | DIRS.find(dir => dir.dx === nx - x && dir.dy === ny - y).bit;
    }, 0);
    const kind = i === 0 ? 'source' : i === route.length - 1 ? 'tub' : sand.has(label) ? 'sand' : 'pipe';
    let mask = kind === 'sand' ? 0 : target;
    for (let n = 0; n < (stage.turns[label] ?? 0); n++) mask = rotateMask(mask);
    board[id] = { kind, mask, target };
  });
  return board;
}
