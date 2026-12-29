export const SIZE = 7;
export const CELL = 0.95;
export const BOARD_Y = -1.42;
export const VIEW_WIDTH = 8.2;
export const VIEW_HEIGHT = VIEW_WIDTH * 16 / 9;
export const TIMING = { swap: 0.16, clear: 0.23, fall: 0.30 };

export const GEMS = [
  { name: 'Ruby', color: 0xf83e68, highlight: 0xffa8b1, shape: 8 },
  { name: 'Amber', color: 0xffa82c, highlight: 0xffe78c, shape: 6 },
  { name: 'Jade', color: 0x25dba6, highlight: 0xb2ffcd, shape: 4 },
  { name: 'Sapphire', color: 0x4e8cff, highlight: 0xb4deff, shape: 5 },
  { name: 'Amethyst', color: 0xae5aff, highlight: 0xf1aaff, shape: 6 },
  { name: 'Aqua', color: 0x32d7ea, highlight: 0xadfdff, shape: 8 },
];

// Each trap is [row, column, armor]. Armor defaults to one hit.
export const STAGES = [
  { name: 'The Spike Vault', moves: 16, colors: 5, seed: 108, traps: [[1, 2], [2, 4], [3, 3], [4, 1], [5, 4]] },
  { name: 'Copper Gate', moves: 16, colors: 5, seed: 239, traps: [[1, 1], [1, 5], [3, 2, 2], [3, 4, 2], [5, 1], [5, 5]] },
  { name: 'The Broken Stair', moves: 17, colors: 5, seed: 371, traps: [[0, 1], [1, 2], [2, 3, 2], [3, 4, 2], [4, 5, 2], [5, 6], [6, 6]] },
  { name: 'Lantern Crypt', moves: 18, colors: 5, seed: 493, traps: [[0, 0], [0, 6], [2, 2, 2], [2, 4, 2], [4, 2, 2], [4, 4, 2], [6, 0], [6, 6]] },
  { name: 'The Iron Ring', moves: 18, colors: 5, seed: 518, traps: [[0, 3, 2], [1, 1, 2], [1, 5, 2], [3, 0, 2], [3, 6, 2], [5, 1, 2], [5, 5, 2], [6, 3, 2]] },
  { name: 'Flooded Treasury', moves: 19, colors: 6, seed: 628, traps: [[2, 0], [2, 6], [3, 1, 2], [3, 5, 2], [4, 2, 2], [4, 4, 2], [5, 3, 2], [6, 2], [6, 4]] },
  { name: 'The Split Cells', moves: 21, colors: 6, seed: 761, traps: [[0, 1, 2], [0, 5, 2], [1, 1], [1, 5], [3, 0, 2], [3, 6, 2], [5, 1], [5, 5], [6, 1, 2], [6, 5, 2]] },
  { name: 'Obsidian Hall', moves: 20, colors: 6, seed: 872, traps: [[0, 3, 2], [1, 3, 2], [2, 2, 2], [2, 4, 2], [3, 0, 2], [3, 6, 2], [4, 2, 2], [4, 4, 2], [5, 3, 2], [6, 3, 2]] },
  { name: 'The Crown Forge', moves: 21, colors: 6, seed: 902, traps: [[0, 0, 2], [0, 6, 2], [1, 2, 2], [1, 4, 2], [2, 3, 2], [3, 2, 2], [3, 4, 2], [4, 3, 2], [5, 2, 2], [5, 4, 2], [6, 0, 2], [6, 6, 2]] },
  { name: 'The Last Lock', moves: 24, colors: 6, seed: 1039, traps: [[0, 0, 2], [0, 3, 2], [0, 6, 2], [1, 1, 2], [1, 5, 2], [2, 3, 2], [3, 2, 2], [3, 4, 2], [4, 3, 2], [5, 1, 2], [5, 5, 2], [6, 0, 2], [6, 3, 2], [6, 6, 2]] },
];
