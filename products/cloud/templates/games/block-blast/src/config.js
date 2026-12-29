export const SIZE = 8;
export const MAX_FRAME = 0.05;
export const SCORING = { block: 10, line: 100, chain: 40 };
export const PALETTE = [
  ['#aaffec', '#42ded1', '#147e93'],
  ['#fff2aa', '#ffc752', '#b65b27'],
  ['#f3cbff', '#bd78f2', '#6737ae'],
  ['#bee4ff', '#5a9ff6', '#2a4bac'],
  ['#ffd6c7', '#fe8c8c', '#b83764'],
  ['#e6ffb6', '#a4d861', '#4e843e'],
];

const shapes = {
  dot: ['#'], bar2: ['##'], bar3: ['###'], bar4: ['####'], bar5: ['#####'],
  pole2: ['#', '#'], pole3: ['#', '#', '#'], pole4: ['#', '#', '#', '#'],
  elbow: ['#.', '##'], corner: ['.##', '..#'], boot: ['#..', '###'],
  zig: ['##.', '.##'], tee: ['###', '.#.'], square: ['##', '##'],
  slab: ['###', '###'], tower: ['##', '##', '##'], jumbo: ['###', '###', '###'],
};

export const PIECES = Object.fromEntries(Object.entries(shapes).map(([name, rows]) => [
  name, {
    width: rows[0].length,
    height: rows.length,
    cells: rows.flatMap((row, y) => Array.from(row).flatMap((cell, x) => cell === '#' ? [[x, y]] : [])),
  },
]));

// Rows are bottom-aligned. A dot is empty and digits are palette indexes starting at 1.
// Opening trays repeat on restart. The pool controls subsequent trays.
export const STAGES = [
  { name: 'First Spark', goal: 2, moves: 14, rows: ['333333..', '11111...'],
    trays: [['bar3', 'elbow', 'bar2']], pool: ['bar3', 'bar2', 'square', 'elbow', 'pole2', 'tee'] },
  { name: 'Twin Circuit', goal: 3, moves: 15, rows: ['.44444..', '111...11', '222...22'],
    trays: [['slab', 'bar2', 'pole3']], pool: ['bar3', 'bar4', 'pole3', 'square', 'corner', 'zig'] },
  { name: 'Vertical Lift', goal: 4, moves: 17, rows: ['.....1..', '.....1..', '.....2..', '.....2..', '44444..4', '33333..3'],
    trays: [['pole4', 'square', 'bar3']], pool: ['pole3', 'bar3', 'pole4', 'boot', 'square', 'zig'] },
  { name: 'Switchback', goal: 5, moves: 18, rows: ['...22222', '1...1111', '..333333', '...44444'],
    trays: [['zig', 'bar3', 'bar2'], ['bar3', 'tee', 'square']], pool: ['zig', 'bar3', 'pole3', 'boot', 'corner', 'tee'] },
  { name: 'Foundry', goal: 6, moves: 20, rows: ['55555...', '44444...', '33333...', '..222222', '..111111'],
    trays: [['jumbo', 'square', 'tee']], pool: ['jumbo', 'bar4', 'pole4', 'slab', 'corner', 'square', 'zig'] },
  { name: 'Crossfire', goal: 7, moves: 21, rows: ['...2....', '...2....', '...2....', '...2....', '...2....', '...2....', '444.4444', '111.1111'],
    trays: [['pole2', 'bar4', 'boot']], pool: ['pole2', 'bar4', 'pole4', 'corner', 'tee', 'tower', 'square'] },
  { name: 'Dead Channel', goal: 8, moves: 23, rows: ['5..444..', '5....4..', '5.222444', '5.222333', '5....111', '5....111', '5....333'],
    trays: [['pole3', 'tower', 'bar5'], ['slab', 'pole4', 'corner']], pool: ['tower', 'boot', 'bar5', 'tee', 'zig', 'pole4', 'corner'] },
  { name: 'Stack Pressure', goal: 9, moves: 24, rows: ['444...11', '222...11', '333...55', '..666666', '..111111', '..444444'],
    trays: [['jumbo', 'tower', 'pole4'], ['zig', 'boot', 'slab']], pool: ['jumbo', 'boot', 'bar4', 'slab', 'tower', 'pole4', 'tee'] },
  { name: 'Aftershock', goal: 10, moves: 25, rows: ['66..2222', '66..2222', '55...333', '55...333', '11...444', '11....44', '11....44'],
    trays: [['square', 'jumbo', 'slab'], ['bar4', 'slab', 'pole3']], pool: ['slab', 'pole4', 'bar5', 'tower', 'zig', 'tee', 'jumbo'] },
  { name: 'Core Meltdown', goal: 12, moves: 28, rows: ['11..6..3', '11..6..3', '22..6..3', '22..6..3', '44..5..3', '44..5..3', '44..5..3', '44..5..3'],
    trays: [['pole4', 'tower', 'tower'], ['slab', 'square', 'pole4']], pool: ['pole4', 'tower', 'slab', 'bar5', 'tee', 'boot', 'jumbo'] },
];

export const ENDLESS = { name: 'Endless', goal: 0, moves: 0, rows: [],
  trays: [['bar3', 'elbow', 'square']], pool: Object.keys(PIECES) };
