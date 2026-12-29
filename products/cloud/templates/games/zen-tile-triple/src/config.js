export const BOARD = {
  width: 400,
  height: 760,
  tile: 55,
  thickness: 6,
  pitch: 61,
  centerX: 200,
  centerY: 350,
  trayX: 27,
  trayY: 605,
  trayPitch: 50,
  trayTile: 44,
  slots: 7,
  comboWindow: 4.5,
};

export const PALETTE = {
  deep: '#071c19',
  jade: '#246e57',
  mint: '#b9eed0',
  ivory: '#fffae7',
  gold: '#f6d48f',
};

export const SYMBOLS = [
  { id: 'leaf', name: 'Leaf', ink: '#27694f', light: '#d8efb6' },
  { id: 'sun', name: 'Sun', ink: '#9c511b', light: '#ffdf94' },
  { id: 'wave', name: 'Wave', ink: '#27687c', light: '#bdeaf0' },
  { id: 'lotus', name: 'Lotus', ink: '#a2485b', light: '#f9cbd0' },
  { id: 'moon', name: 'Moon', ink: '#5e5090', light: '#e1d8ff' },
  { id: 'stone', name: 'Stone', ink: '#496977', light: '#d8e8e6' },
  { id: 'wind', name: 'Wind', ink: '#246f6c', light: '#bde9dc' },
  { id: 'spark', name: 'Spark', ink: '#984e35', light: '#ffceb0' },
];

// Layer masks are read bottom to top. Dots are gaps, X marks a tile.
// Each layer's offset is in fractions of a grid step. Keep the total a multiple of three.
export const LEVELS = [
  { name: 'First Light', symbols: 3, weave: 1, seed: 11, layers: [
    [0, 0, ['.XXX.', '.XXX.', '.XXX.']], [.22, -.18, ['XX']],
    [-.42, -.38, ['X']],
  ] },
  { name: 'Still Water', symbols: 4, weave: 1, seed: 29, layers: [
    [0, 0, ['.XXX.', 'XXXXX', '.XXX.']], [.28, -.24, ['XX', 'XX']],
  ] },
  { name: 'Bamboo Path', symbols: 4, weave: 2, seed: 41, layers: [
    [0, 0, ['XX.XX', '.XXX.', 'XX.XX', '.XXX.']], [-.29, -.28, ['.X.', 'XXX']],
  ] },
  { name: 'Lotus Court', symbols: 5, weave: 2, seed: 67, layers: [
    [0, 0, ['..X..', '.XXX.', 'XXXXX', '.XXX.', '..X..']], [.31, -.2, ['.X.', 'XXX', 'X.X']],
    [-.25, -.34, ['XX']],
  ] },
  { name: 'Hidden Spring', symbols: 5, weave: 2, seed: 89, layers: [
    [0, 0, ['XX.XX', 'X.X.X', '.XXX.', 'X.X.X', 'XX.XX']], [-.25, -.22, ['X.X', '.X.', 'X.X']],
    [.32, -.35, ['X', 'X']],
  ] },
  { name: 'Moon Bridge', symbols: 6, weave: 2, seed: 103, layers: [
    [0, 0, ['XXXXX', 'X...X', 'XXXXX', 'X...X', 'XXXXX']], [.28, -.27, ['.XX.', 'X..X', '.XX.']],
    [-.27, -.47, ['X.X']],
  ] },
  { name: 'Jade Labyrinth', symbols: 6, weave: 3, seed: 127, layers: [
    [0, 0, ['XXXXX', 'X.X.X', 'XXXXX', 'X.X.X', 'XXXXX']], [-.25, -.2, ['XX..', '.XX.', '..XX']],
    [.25, -.38, ['.X.', 'X.X', '.X.']], [-.15, -.56, ['XX']],
  ] },
  { name: 'Cloud Pavilion', symbols: 7, weave: 3, seed: 149, layers: [
    [0, 0, ['.XXX.', 'XXXXX', 'XXXXX', 'XXXXX', '.XXX.']], [.26, -.21, ['XX.XX', '.XXX.', 'XX.XX']],
    [-.25, -.41, ['.X.', 'XXX', '.X.']], [.18, -.56, ['XX']],
  ] },
  { name: 'Silent Peaks', symbols: 8, weave: 3, seed: 173, layers: [
    [0, 0, ['XXXXX', 'XXXXX', 'XX.XX', 'XXXXX', 'XXXXX']], [-.27, -.2, ['X.X.X', '.XXX.', 'X.X.X']],
    [.27, -.42, ['.XX.', 'X..X', '.XX.']], [-.18, -.6, ['.X.', 'X.X']],
  ] },
  { name: 'Eternal Garden', symbols: 8, weave: 3, seed: 199, layers: [
    [0, 0, ['XXXXX', 'XXXXX', 'XXXXX', 'XXXXX', 'XXXXX']], [.26, -.18, ['.XXX.', 'XXXXX', '.XXX.']],
    [-.25, -.38, ['X.X', 'XXX', 'X.X']], [.2, -.55, ['.X.', 'XXX']],
    [-.18, -.74, ['X']],
  ] },
];
