export const SIZE = 8;
export const TRAY_SIZE = 3;
export const POINTS_PER_GEM = 5;
export const POINTS_PER_LINE = 80;
export const MAX_FRAME_TIME = 0.05;
export const BACKGROUND = './assets/bg.jpg';

export const PALETTE = {
  amethyst: ['#f0caff', '#a45df3', '#6033bd', '#351573'],
  aqua: ['#c8fff7', '#32e1d4', '#0795a9', '#075369'],
  rose: ['#ffe0f3', '#fd73b7', '#cc3e89', '#7b1b5a'],
  topaz: ['#fff6c1', '#ffc65e', '#da801d', '#804718'],
  sapphire: ['#d2ebff', '#6da9ff', '#3d64d5', '#243d94'],
  peridot: ['#f0ffbd', '#a6e46e', '#55a54e', '#285e4b'],
};

const shapes = {
  dot: ['#'],
  bar2: ['##'],
  pole2: ['#', '#'],
  bar3: ['###'],
  pole3: ['#', '#', '#'],
  elbow: ['#.', '##'],
  hook: ['##', '.#', '.#'],
  square: ['##', '##'],
  tee: ['###', '.#.'],
  step: ['.##', '##.'],
  stair: ['#.', '##', '.#'],
  bar4: ['####'],
  pole4: ['#', '#', '#', '#'],
  cup: ['#.#', '###'],
  cross: ['.#.', '###', '.#.'],
  slab: ['###', '###'],
};

export const SHAPES = Object.fromEntries(Object.entries(shapes).map(([id, mask]) => [
  id,
  { width: mask[0].length, height: mask.length, cells: mask.flatMap((row, y) =>
    [...row].flatMap((tile, x) => tile === '#' ? [[x, y]] : [])) },
]));

// Omitted board rows start empty. Each opening is dealt in groups of three.
export const STAGES = [
  { name: 'First Spark', goal: 2, rows: { 3: '######..', 6: '...#####' },
    opening: ['bar2', 'bar3', 'elbow', 'square', 'bar2', 'pole3'], tier: 0 },
  { name: 'Rose Arcade', goal: 3, rows: { 2: '#####...', 5: '...#####', 7: '..###.##' },
    opening: ['bar3', 'bar3', 'square', 'elbow', 'pole2', 'bar4'], tier: 0 },
  { name: 'Sapphire Steps', goal: 3, rows: { 0: '...#....', 1: '...#....', 2: '...#....', 3: '...#....', 4: '..##....', 7: '#####...' },
    opening: ['pole3', 'bar3', 'tee', 'bar2', 'step', 'elbow'], tier: 1 },
  { name: 'Topaz Crossing', goal: 4, rows: { 0: '...#....', 1: '...#....', 2: '...#....', 3: '###.####', 4: '...#....', 5: '...#....', 6: '...#....', 7: '...#....' },
    opening: ['dot', 'bar4', 'hook', 'square', 'step', 'pole4'], tier: 1 },
  { name: 'Jade Switchback', goal: 4, rows: { 1: '###..###', 2: '......#.', 3: '....###.', 5: '...#####', 6: '..##....', 7: '.##.....' },
    opening: ['bar2', 'bar3', 'stair', 'square', 'pole4', 'step'], tier: 1 },
  { name: 'Violet Vault', goal: 5, rows: { 0: '##.....#', 1: '##.....#', 2: '##.....#', 4: '###....#', 5: '..##...#', 6: '..##...#', 7: '...#####' },
    opening: ['bar4', 'pole4', 'bar3', 'stair', 'cup', 'elbow'], tier: 2 },
  { name: 'Prism Terrace', goal: 5, rows: { 0: '##...###', 1: '##...###', 3: '.....#..', 4: '.##..#..', 5: '.##..###', 7: '####....' },
    opening: ['slab', 'bar4', 'tee', 'pole3', 'cross', 'hook'], tier: 2 },
  { name: 'Opal Labyrinth', goal: 6, rows: { 0: '###.#...', 1: '....#..#', 2: '.####..#', 3: '.......#', 4: '##...###', 5: '##.#...#', 6: '.#.....#', 7: '.#.###.#' },
    opening: ['dot', 'bar3', 'step', 'slab', 'pole2', 'cup'], tier: 2 },
  { name: 'Crown Chamber', goal: 7, rows: { 0: '###..###', 1: '###..###', 2: '..#..#..', 3: '#.#..#.#', 4: '#.#..#.#', 5: '..#..#..', 6: '...##...', 7: '###..###' },
    opening: ['square', 'bar2', 'pole2', 'cross', 'slab', 'step'], tier: 3 },
  { name: 'Heart of the Prism', goal: 8, rows: { 0: '...##...', 1: '##.##.##', 2: '##....##', 3: '###..###', 4: '###..###', 5: '##....##', 6: '##.##.##', 7: '...##...' },
    opening: ['square', 'pole2', 'pole2', 'hook', 'slab', 'cross'], tier: 3 },
];

export const DEAL_POOLS = [
  ['dot', 'bar2', 'pole2', 'bar3', 'pole3', 'elbow', 'square', 'tee'],
  ['bar2', 'pole2', 'bar3', 'pole3', 'elbow', 'square', 'tee', 'step', 'hook', 'bar4'],
  ['bar2', 'pole2', 'bar3', 'pole3', 'square', 'step', 'hook', 'bar4', 'pole4', 'stair', 'cup', 'cross'],
  ['bar2', 'pole2', 'bar3', 'pole3', 'square', 'step', 'hook', 'bar4', 'pole4', 'stair', 'cup', 'cross', 'slab'],
];
