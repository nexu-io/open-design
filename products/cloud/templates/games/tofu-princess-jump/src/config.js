export const FIELD = {
  width: 390,
  slabHeight: 30,
  gravity: 1240,
  jumpSpeed: 382,
  step: 1 / 120,
  perfect: 13,
  playerRadius: 10,
};

export const PALETTES = [
  { top: '#fff8db', light: '#fff0c3', face: '#efba84', shade: '#bd795f', line: '#73475c', glaze: '#fff9ee' },
  { top: '#ffe8eb', light: '#ffd0d3', face: '#e99ca9', shade: '#ac647e', line: '#794759', glaze: '#fff5eb' },
  { top: '#f1f7cd', light: '#ddeaa7', face: '#b4c586', shade: '#7c9867', line: '#526b60', glaze: '#fdffdd' },
  { top: '#f2e7ff', light: '#e6d4fb', face: '#bca8e2', shade: '#8876ae', line: '#5f537e', glaze: '#fff4fe' },
];

export const LEVELS = [
  { name: 'Peach Meadow', goal: 6, speed: 145, width: 156, growth: 4, pattern: [-1, 1] },
  { name: 'Honey Steps', goal: 8, speed: 154, width: 150, growth: 5, pattern: [1, -1, -1] },
  { name: 'Berry Terrace', goal: 9, speed: 166, width: 144, growth: 5, pattern: [-1, -1, 1, 1] },
  { name: 'Mint Orchard', goal: 10, speed: 177, width: 139, growth: 5, pattern: [1, -1, 1] },
  { name: 'Cloud Kitchen', goal: 11, speed: 189, width: 133, growth: 6, pattern: [-1, 1, 1, -1] },
  { name: 'Sugarwind Pass', goal: 12, speed: 198, width: 128, growth: 6, pattern: [1, 1, -1] },
  { name: 'Lavender Lift', goal: 13, speed: 210, width: 123, growth: 6, pattern: [-1, 1, -1, -1] },
  { name: 'Moonrise Bakery', goal: 14, speed: 221, width: 118, growth: 6, pattern: [1, -1, -1, 1, 1] },
  { name: 'Golden Canopy', goal: 15, speed: 234, width: 112, growth: 7, pattern: [-1, -1, 1, -1, 1] },
  { name: 'Crown of Clouds', goal: 16, speed: 247, width: 106, growth: 7, pattern: [1, -1, 1, 1, -1] },
  { name: 'Endless Sky', goal: Infinity, speed: 155, width: 150, growth: 7, pattern: [-1, 1, -1, -1, 1, 1] },
];

export const CENTER = FIELD.width / 2;
export const FLIGHT_TO_SLAB = (FIELD.jumpSpeed + Math.sqrt(
  FIELD.jumpSpeed ** 2 - 2 * FIELD.gravity * FIELD.slabHeight
)) / FIELD.gravity;
