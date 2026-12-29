export const WIDTH = 390;
export const HEIGHT = WIDTH * 16 / 9;
export const COLS = 48;
export const ROWS = 54;
export const CELL = 7;
export const TILE = 4;
export const BOARD = { x: 27, y: 139, w: COLS * CELL, h: ROWS * CELL };
export const RACK = { x: 24, y: HEIGHT * .817, w: 342, h: HEIGHT * .112 };
export const STONE = 255;
export const STEP = 1 / 120;
export const FALL_SPEED = 94;
export const CLEAR_TIME = .28;
export const DANGER_ROWS = 5;

export const PALETTE = [
  { name: 'Amber', light: '#fff1ae', face: '#ffc46a', deep: '#e4783d', shadow: '#9c402d' },
  { name: 'Orchid', light: '#ffe1fc', face: '#ee8bdc', deep: '#c350b0', shadow: '#752959' },
  { name: 'Mint', light: '#cbfff0', face: '#78e5c0', deep: '#2ab29d', shadow: '#1d665f' },
  { name: 'Azure', light: '#d7efff', face: '#8db9ff', deep: '#567fe6', shadow: '#3c4594' },
  { name: 'Coral', light: '#ffddd0', face: '#ff957e', deep: '#e85571', shadow: '#8f334e' },
];

export const SHAPES = {
  beam: [[0, 0], [1, 0], [2, 0], [3, 0]],
  square: [[0, 0], [1, 0], [0, 1], [1, 1]],
  crown: [[1, 0], [0, 1], [1, 1], [2, 1]],
  perch: [[0, 0], [0, 1], [1, 1], [2, 1]],
  step: [[0, 0], [1, 0], [1, 1], [2, 1]],
};

export const SLOT_WIDTH = (RACK.w - 18) / 3;

// Terrain digits are stone heights in bands four grains wide. Starter rows use
// palette indices starting at 1, with dots marking gaps to fill.
export const LEVELS = [
  { name: 'First Drift', goal: 1, moves: 9, colors: [1, 2], terrain: '000000000000', starter: '1111....1111', tray: [['beam', 1], ['crown', 2], ['square', 1]], hint: 'Drop amber into the gap to make your first bridge.' },
  { name: 'Rose Basin', goal: 2, moves: 15, colors: [2, 1, 3], terrain: '222211112222', starter: '2222....2222', tray: [['step', 3], ['beam', 2], ['perch', 1]] },
  { name: 'Jade Cut', goal: 3, moves: 22, colors: [3, 2, 1], terrain: '432100001234', starter: '333......333', tray: [['beam', 3], ['crown', 2], ['perch', 3]] },
  { name: 'Blue Fault', goal: 3, moves: 20, colors: [4, 3, 2], terrain: '014431134410', starter: '444......444', tray: [['square', 4], ['beam', 4], ['step', 3]] },
  { name: 'Coral Shelf', goal: 4, moves: 28, colors: [5, 1, 4], terrain: '222678876222', starter: '5555....5555', tray: [['step', 5], ['beam', 1], ['perch', 5]] },
  { name: 'Twin Dunes', goal: 4, moves: 26, colors: [1, 3, 2, 5], terrain: '146410014641', starter: '11..1111..11', tray: [['beam', 1], ['crown', 2], ['square', 1]] },
  { name: 'Prism Trench', goal: 5, moves: 35, colors: [2, 3, 4, 5], terrain: '975310013579', starter: '22........22', tray: [['beam', 2], ['step', 2], ['square', 4]] },
  { name: 'Broken Mesa', goal: 5, moves: 32, colors: [3, 4, 5, 1], terrain: '126621126621', starter: '333..33..333', tray: [['perch', 3], ['beam', 4], ['beam', 3]] },
  { name: 'Ember Vault', goal: 6, moves: 41, colors: [5, 2, 1, 4, 3], terrain: '579753357975', starter: '55...55...55', tray: [['beam', 5], ['square', 1], ['crown', 5]] },
  { name: 'Horizon Crown', goal: 7, moves: 46, colors: [4, 1, 5, 3, 2], terrain: '036899986320', starter: '444......444', tray: [['beam', 4], ['step', 4], ['perch', 3]] },
];
