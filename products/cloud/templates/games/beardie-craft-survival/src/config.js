export const GRID = { columns: 8, rows: 5, cell: 68 };
export const RULES = { moveSeconds: 0.14, maxFrame: 0.05, berrySteps: 4, thornCost: 2 };
export const PALETTES = {
  fern: { grass: '#577653', light: '#789268', dark: '#385a44', rim: '#213c31', water: '#488b86', glow: '#eed995' },
  amber: { grass: '#74794b', light: '#9b9359', dark: '#535d39', rim: '#393b2a', water: '#568d80', glow: '#f9ce78' },
  dusk: { grass: '#526675', light: '#71877d', dark: '#3a505d', rim: '#283c49', water: '#538d9e', glow: '#dfcbfb' },
  frost: { grass: '#617b7b', light: '#8fa29b', dark: '#405f66', rim: '#2e4851', water: '#6294ad', glow: '#d8ebd3' },
};

export const DIRECTIONS = {
  up: { x: 0, y: -1 }, right: { x: 1, y: 0 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 },
};

// S start, H shelter, W wood, R stone, B berries, ^ briars, ~ river.
export const LEVELS = [
  { name: 'Fern Hollow', biome: 'fern', steps: 20, wood: 2, stone: 1, map: [
    '..W..~..', '.~...~R.', 'S.W..~.H', '...B....', '.....^..',
  ] },
  { name: 'Birch Bend', biome: 'fern', steps: 21, wood: 2, stone: 2, map: [
    '.R.....H', '...~~...', 'S.W..^R.', '.~~.~~..', '..B...W.',
  ] },
  { name: 'Copper Creek', biome: 'amber', steps: 21, wood: 3, stone: 1, map: [
    'W..~...H', '.^.~.W..', 'S..B.^..', '.~.~...R', 'W..~....',
  ] },
  { name: 'Briarbank', biome: 'amber', steps: 17, wood: 2, stone: 2, map: [
    '..R..^..', 'S.^~.W.H', '.W.~^...', '..B~.R..', '^.......',
  ] },
  { name: 'Splitwater', biome: 'fern', steps: 17, wood: 3, stone: 2, map: [
    'S.W~.R.H', '.^.~.^..', '.W.B.W..', '~~~.~.~~', '...R....',
  ] },
  { name: 'Cinder Grove', biome: 'amber', steps: 17, wood: 3, stone: 2, map: [
    'R..^....', '.~.~~W..', 'W.S...^H', '.^.~.R..', '...WB...',
  ] },
  { name: 'Mooncap Mire', biome: 'dusk', steps: 23, wood: 3, stone: 2, map: [
    'S.~W...R', 'W...~.^H', '~^~.~~..', 'R...B...', '..~.^.W.',
  ] },
  { name: 'Frostwood', biome: 'frost', steps: 19, wood: 3, stone: 3, map: [
    '...RW..H', 'W~~.~.~~', '..S.^R..', '.~.~^.^.', 'R..B.W..',
  ] },
  { name: 'Long Dusk', biome: 'dusk', steps: 22, wood: 3, stone: 3, map: [
    'W.^.R...', '.~~...WH', 'S.B~.^..', '^...~~R.', 'R.W.....',
  ] },
  { name: 'Last Light', biome: 'frost', steps: 20, wood: 4, stone: 3, map: [
    'S.W~.R.H', '.~.^.W..', 'R.B~.^R.', '..W~.~~.', '.^...W..',
  ] },
];

export const formatStage = index => String(index + 1).padStart(2, '0');
