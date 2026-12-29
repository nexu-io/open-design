export const VIEW = Object.freeze({ width: 390, height: 693 });
export const RULES = Object.freeze({
  tileWidth: 48,
  tileHeight: 53,
  traySlots: 7,
  shelfSlots: 3,
  powerUses: 1,
  pointsPerTriple: 300,
  cleanStageBonus: 150,
});
export const LAYOUT = Object.freeze({
  boardCenter: 318,
  rowStep: 57,
  columnStep: 25,
  layerLift: 11,
  tray: { x: 17, y: 546, width: 356, height: 58, step: 49, first: 48 },
  shelf: { y: 511, step: 38, first: 157 },
});
export const PALETTE = Object.freeze({
  ink: '#44292b',
  plum: '#672f40',
  berry: '#c83d56',
  cream: '#fff7df',
  gold: '#e1a53d',
  leaf: '#428357',
  tileLight: '#fffff4',
  tileShade: '#f2e5c1',
  tileEdge: '#bfa177',
  tileBase: '#9e7655',
  woodLight: '#bd8460',
  woodDark: '#754935',
  woodSlot: '#644034',
  bursts: ['#f6687d', '#ffd56c', '#fffaf0', '#8fd37b'],
});

export const ICONS = [
  'Strawberry', 'Carrot', 'Milk', 'Corn', 'Bell', 'Clover',
  'Wool', 'Bucket', 'Wheat', 'Apple', 'Barn', 'Sunflower',
];

// Each string is a row on a 13-column half-tile grid. Layers run bottom to top.
// The deal fans triples across independently accessible stacks using the stage seed.
export const STAGES = [
  {
    name: 'First Harvest', seed: 24, kinds: 4, spread: 2,
    layers: [['..x.x.x.x.x..', '..x.x.x.x.x..', '....x.x......']],
  },
  {
    name: 'Berry Tangle', seed: 211, kinds: 7, spread: 5,
    layers: [
      ['..x.x.x.x.x..', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', '..x.x.x.x.x..'],
      ['...x.x.x.x...', '.x.x.x.x.x.x.', '.x.x.x.x.x.x.', '...x.x.x.x...'],
      ['....x...x....', '..x.x.x.x.x..', '....x...x....'],
    ],
  },
  {
    name: 'Clover Cross', seed: 536, kinds: 8, spread: 5,
    layers: [
      ['....x...x....', '..x.x.x.x.x..', 'x.x.x.x.x.x.x', '..x.x.x.x.x..', '....x.x.x....'],
      ['...x.....x...', '.x.x.x.x.x.x.', '...x.x.x.x...', '.x.x.x.x.x.x.'],
      ['.....x.x.....', '...x.x.x.x...', '.....x.x.....'],
    ],
  },
  {
    name: 'Orchard Walls', seed: 427, kinds: 8, spread: 5,
    layers: [
      ['x.x.x...x.x.x', 'x.x.x...x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x...x.x.x'],
      ['.x.x.....x.x.', '.x.x.x.x.x.x.', '.x.x.....x.x.', '.x.x.x.x.x.x.'],
      ['..x.x...x.x..', '....x.x.x....', '..x.x...x.x..'],
    ],
  },
  {
    name: 'Corn Maze', seed: 823, kinds: 9, spread: 5,
    layers: [
      ['x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x'],
      ['.x.x.x.x.x.x.', '.x...x.x...x.', '.x...x.x...x.', '.x.x.x.x.x.x.'],
      ['....x.x.x....', '..x.x...x.x..', '....x.x.x....'],
      ['.....x.x.....', '.............', '.....x.x.....'],
    ],
  },
  {
    name: 'Woolly Ridge', seed: 938, kinds: 9, spread: 5,
    layers: [
      ['x.x.......x.x', 'x.x.x...x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', '..x.x.x.x.x..', '....x.x.x....'],
      ['.x.x.....x.x.', '.x.x.x.x.x.x.', '.x.x.x.x.x.x.', '...x.x.x.x...', '.....x.x.....'],
      ['..x.x...x.x..', '....x.x.x....', '....x.x.x....'],
      ['.....x.x.....'],
    ],
  },
  {
    name: 'Bell Towers', seed: 508, kinds: 10, spread: 5,
    layers: [
      ['x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x'],
      ['.x.x.x.x.x.x.', '.x.x.....x.x.', '.x.x.....x.x.', '.x.x.x.x.x.x.'],
      ['..x.x...x.x..', '..x.x...x.x..', '..x.x...x.x..'],
      ['...x.....x...', '...x.....x...', '.....x.......'],
    ],
  },
  {
    name: 'Sunflower Spiral', seed: 633, kinds: 11, spread: 5,
    layers: [
      ['..x.x.x.x.x..', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', '..x.x.x.x.x..'],
      ['.x.x.x.x.x.x.', '.x.x.x.x.x.x.', '.x.x.x.x.x.x.', '.x.x.x.x.x.x.', '...x.x.x.x...'],
      ['....x.x.x....', '..x.x.x.x.x..', '..x.x.x.x....', '....x.x.x....'],
      ['.....x.x.....', '...x.x.......', '.....x.x.....'],
    ],
  },
  {
    name: 'The Old Barn', seed: 1203, kinds: 12, spread: 5,
    layers: [
      ['......x......', '....x.x.x....', '..x.x.x.x.x..', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x'],
      ['...x.x.x.x...', '.x.x.x.x.x.x.', '.x.x.x.x.x.x.', '.x.x.x.x.x.x.', '.x.x.x.x.x.x.'],
      ['....x.x.x....', '..x.x.x.x.x..', '..x.x.x.x.x..', '..x.x.x.x.x..'],
      ['.....x.x.....', '...x.x.x.x...', '...x.x.x.x...'],
      ['......x......', '....x...x....', '......x......'],
    ],
  },
  {
    name: 'Hamster’s Hoard', seed: 5665, kinds: 12, spread: 5,
    layers: [
      ['x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x', 'x.x.x.x.x.x.x'],
      ['.x.x.x.x.x.x.', '.x.x.x.x.x.x.', '.x.x.x.x.x.x.', '.x.x.x.x.x.x.', '.x.x.x.x.x.x.'],
      ['..x.x.x.x.x..', '..x.x.x.x.x..', '..x.x.x.x.x..', '..x.x.x.x.x..'],
      ['...x.x.x.x...', '...x.x.x.x...', '...x.x.x.x...'],
      ['....x.x.x....', '....x.x.x....', '....x.x.x....', '......x......'],
    ],
  },
];
