export const VIEW = { width: 390, height: 390 * 16 / 9, boardX: 195, boardY: 322, trayY: 548 };
export const RULES = { slots: 3, placementPoints: 10, linePoints: 100, cellPoints: 12, maxDelta: 0.05 };
export const AXES = [
  ({ q }) => q,
  ({ r }) => r,
  ({ q, r }) => -q - r,
];

export const GEMS = [
  { light: '#cffff8', face: '#37e4dd', edge: '#097d9d', dark: '#114365' },
  { light: '#e7daff', face: '#a888ff', edge: '#6147d4', dark: '#38257a' },
  { light: '#ffeac0', face: '#ffc064', edge: '#dc7154', dark: '#80395a' },
  { light: '#ffd6ed', face: '#fb81c5', edge: '#b74092', dark: '#68285c' },
  { light: '#ddebff', face: '#7fb0ff', edge: '#3c6ad7', dark: '#223b83' },
];

export const SHAPES = {
  dot: [[0, 0]],
  pair: [[0, 0], [1, 0]],
  down: [[0, 0], [0, 1]],
  slash: [[0, 0], [-1, 1]],
  bar: [[0, 0], [-1, 0], [1, 0]],
  stem: [[0, 0], [0, -1], [0, 1]],
  rake: [[0, 0], [1, -1], [-1, 1]],
  crown: [[0, 0], [1, -1], [1, 0]],
  cup: [[0, 0], [-1, 1], [0, 1]],
  bend: [[0, 0], [1, 0], [0, 1]],
  hook: [[0, 0], [-1, 0], [0, 1], [0, 2]],
  kite: [[0, 0], [1, 0], [0, 1], [1, 1]],
  wave: [[0, 0], [1, 0], [-1, 1], [-1, 2]],
  fan: [[0, 0], [1, -1], [1, 0], [0, 1]],
  flare: [[0, 0], [-1, 0], [1, 0], [-1, 1], [0, 1]],
  arc: [[0, 0], [-1, 0], [-1, 1], [0, 1], [1, 0]],
};

// Seams prefill one line each: [axis, line index, omitted positions, gem color].
// Positions are counted in ascending q, then r. Each stage repeats its authored tray sequence.
export const LEVELS = [
  { name: 'First Light', radius: 3, goal: 2, seams: [[1, 0, [3, 4], 0]], stones: [[-1, -1, 1], [0, 2, 2], [2, -2, 4]], deck: ['pair', 'dot', 'cup', 'down', 'bar', 'dot', 'slash', 'bend', 'crown'] },
  { name: 'Blue Current', radius: 3, goal: 3, seams: [[0, 0, [2, 3], 4], [2, -2, [1, 2], 0]], stones: [[-2, 0, 1], [1, -2, 2]], deck: ['down', 'slash', 'bar', 'dot', 'stem', 'cup', 'pair', 'rake', 'bend'] },
  { name: 'Prism Crossing', radius: 3, goal: 4, seams: [[0, 0, [3], 1], [1, 0, [3], 0]], stones: [[2, -1, 2], [-2, 1, 4]], deck: ['dot', 'rake', 'crown', 'pair', 'stem', 'bend', 'slash', 'bar', 'cup'] },
  { name: 'Opal Garden', radius: 3, goal: 5, seams: [[1, -1, [2, 3], 3], [2, 2, [1, 2, 3], 2]], stones: [[2, 0, 4], [-1, 2, 0], [-2, 0, 1]], deck: ['pair', 'rake', 'kite', 'down', 'dot', 'hook', 'stem', 'fan', 'bar', 'slash', 'crown', 'dot'] },
  { name: 'Violet Vault', radius: 4, goal: 7, seams: [[0, -2, [2, 3, 4], 1], [1, 2, [3, 4], 4]], stones: [[-3, 0, 3], [3, -2, 0], [1, -3, 2], [0, 0, 1]], deck: ['stem', 'pair', 'fan', 'cup', 'rake', 'hook', 'dot', 'kite', 'bar', 'slash', 'down', 'crown'] },
  { name: 'Amber Fault', radius: 4, goal: 8, seams: [[2, -1, [3, 4], 2], [0, 2, [2, 3], 3]], stones: [[-2, 2, 0], [-1, -1, 4], [0, 1, 2], [1, -3, 4]], deck: ['slash', 'down', 'wave', 'dot', 'bar', 'fan', 'rake', 'pair', 'flare', 'stem', 'cup', 'dot'] },
  { name: 'Rose Meridian', radius: 4, goal: 10, seams: [[1, 0, [3, 4, 5], 3], [0, -3, [2, 3], 1], [2, -3, [2, 3, 4], 0]], stones: [[-1, -1, 2], [2, -2, 4], [0, 3, 1]], deck: ['bar', 'down', 'rake', 'arc', 'dot', 'kite', 'hook', 'slash', 'crown', 'stem', 'wave', 'pair'] },
  { name: 'Polar Bloom', radius: 4, goal: 12, seams: [[1, -2, [2, 3, 4], 4], [2, 2, [1, 2, 3], 0], [0, 2, [1, 2, 3], 1]], stones: [[0, -3, 3], [-2, 3, 2], [1, 1, 3], [3, -1, 2]], deck: ['stem', 'bar', 'rake', 'fan', 'arc', 'dot', 'flare', 'slash', 'bend', 'wave', 'down', 'pair'] },
  { name: 'Solar Crown', radius: 4, goal: 14, seams: [[0, 0, [3, 4, 5], 2], [1, 0, [3, 4, 5], 3], [2, 0, [3, 4, 5], 1]], stones: [[3, -2, 4], [2, 1, 0], [-2, -1, 4], [-3, 2, 0]], deck: ['bar', 'stem', 'rake', 'flare', 'crown', 'slash', 'kite', 'dot', 'wave', 'hook', 'dot', 'pair'] },
  { name: 'Infinite Prism', radius: 4, goal: 16, seams: [[0, -2, [2, 3, 4], 4], [1, -2, [3, 4, 5], 1], [2, -2, [1, 2, 3], 3], [1, 3, [1, 2, 3], 2]], stones: [[-4, 3, 0], [3, -4, 2], [1, 1, 4], [0, 0, 0]], deck: ['stem', 'bar', 'rake', 'arc', 'hook', 'down', 'wave', 'cup', 'dot', 'flare', 'kite', 'pair', 'fan', 'slash', 'dot'] },
];
