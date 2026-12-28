export const WIDTH = 400;
export const HEIGHT = WIDTH * 16 / 9;
export const BREACH = 449;
export const SUPPLY_COST = 30;
export const MAX_DT = 1 / 30;

export const PALETTE = {
  acid: '#e8f67b', pale: '#e9edda', muted: '#98ab9d', mint: '#7de5b9',
  ember: '#ff9e5e', danger: '#ff775d', cyan: '#a1f4ff',
};

export const TIERS = [
  { name: 'Scout', damage: 15, interval: .82, speed: 560, range: 278, color: '#a4bf76', dark: '#374f39', light: '#d4e4a6' },
  { name: 'Bulwark', damage: 33, interval: 1.04, speed: 630, range: 307, color: '#bcb979', dark: '#534f32', light: '#f1dda0' },
  { name: 'Siege', damage: 61, interval: 1.24, speed: 720, range: 331, radius: 37, color: '#c5a06c', dark: '#67492e', light: '#ffe0a3' },
  { name: 'Railgun', damage: 102, interval: 1.12, speed: 1600, range: 375, radius: 43, color: '#a7bd88', dark: '#384c3d', light: '#e5f6ae' },
];

export const ENEMIES = {
  s: { name: 'Skirmisher', hp: 25, speed: 44, armor: 1, reward: 7, size: .77 },
  r: { name: 'Raider', hp: 42, speed: 59, armor: 1, reward: 9, size: .87 },
  h: { name: 'Heavy', hp: 96, speed: 29, armor: 2, reward: 14, size: 1.04 },
  c: { name: 'Colossus', hp: 225, speed: 20, armor: 3, reward: 25, size: 1.27 },
};

// A wave token is an enemy type followed by its lane, from left to right.
export const STAGES = [
  { name: 'Foundry Gate', armor: 8, cash: 60, beat: 1.32, reserve: [1, 1, 1], waves: ['s2 s1 s3 s2 s1', 's1 r3 s2 s3 h2 s1'] },
  { name: 'Freight Cut', armor: 8, cash: 56, beat: 1.22, reserve: [1, 1, 1], waves: ['s1 r3 s1 r2 s3', 'h2 s3 r1 s2 r3 h1'] },
  { name: 'Copper Yard', armor: 8, cash: 60, beat: 1.14, reserve: [2, 1, 1], waves: ['r1 r2 r3 s2 h1', 'h3 r2 s1 r1 h2', 'r3 h1 s2 h3 r1'] },
  { name: 'Silo Perimeter', armor: 8, cash: 56, beat: 1.04, reserve: [2, 1, 1], waves: ['s1 s3 r2 h2 r1 r3', 'h1 r1 r3 h3 r2', 'c2 h1 r3 h3 r2'] },
  { name: 'Ashline Depot', armor: 8, cash: 61, beat: .99, reserve: [2, 2, 1, 1], waves: ['r1 r3 h2 r2 r1 h3', 'h3 h1 r2 r3 h2 r1', 'h2 c3 r1 r2 h1 h3'] },
  { name: 'Glass Viaduct', armor: 8, cash: 55, beat: .94, reserve: [2, 2, 1, 1], waves: ['r2 h2 r1 r3 r2 h1', 'c1 r3 h3 r2 h2 r1', 'h1 c2 r2 h3 r3 h2 r1'] },
  { name: 'Black Furnace', armor: 8, cash: 56, beat: .88, reserve: [3, 2, 1, 1], waves: ['h1 r1 h2 r3 h3 r2', 'c3 r1 h2 h1 r3 h2', 'h3 c1 r2 c2 h3 r1 h2'] },
  { name: 'Switchback', armor: 8, cash: 51, beat: .82, reserve: [3, 2, 1, 1], waves: ['r3 r3 h1 r1 h3 r2', 'c2 h1 r1 c3 r2 h2', 'c1 r3 h3 c2 h1 r1 h2'] },
  { name: 'Smelter Crown', armor: 8, cash: 52, beat: .76, reserve: [3, 2, 2, 1], waves: ['h2 h1 r3 h3 r2 h2', 'c1 h3 c2 r3 h2 h1 r1', 'c3 h1 c2 h3 r1 c1 h2 r3'] },
  { name: 'Last Foundry', armor: 8, cash: 50, beat: .70, reserve: [3, 3, 1, 1], waves: ['h1 r2 h3 c2 r1 h1 h3', 'c3 h2 c1 r3 h2 c2 h1', 'c2 c1 c3 h2 r1 h3 c2 h1 h3'] },
];

export const SLOTS = [
  ...[88, 200, 312].map((x) => ({ x, y: 484, w: 91, h: 52 })),
  ...[560, 610].flatMap((y) => [67, 156, 244, 333].map((x) => ({ x, y, w: 80, h: 42 }))),
];

export const slotAt = (x, y) => SLOTS.findIndex(
  (slot) => Math.abs(slot.x - x) <= slot.w / 2 && Math.abs(slot.y - y) <= slot.h / 2,
);
