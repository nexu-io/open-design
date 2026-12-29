export const WIDTH = 12;
export const DEPTH = 10;
export const STEP = 0.34;
export const MIN_HEIGHT = -2;
export const MAX_HEIGHT = 4;
export const MAX_CREATURES = 24;
export const MAX_WATER = 4.2;
export const FLOW_INTERVAL = 1 / 18;

export const TOOLS = {
  dig: { name: 'Dig', color: '#f5bd85', hint: 'Lower the ground to carve a channel.', points: 10 },
  build: { name: 'Build', color: '#ffd479', hint: 'Raise the ground to shape a bank.', points: 10 },
  water: { name: 'Pour', color: '#75e8ff', hint: 'Pour water. It flows downhill and pools behind banks.', points: 8 },
  spawn: { name: 'Spawn', color: '#d2f697', hint: 'Place a hopper on dry ground.', points: 25 },
};

export const PALETTES = {
  fern: { grass: '#70b765', light: '#a0d37a', soil: '#8d5c46', rock: '#433a46', water: '#32c6df', plant: '#c7e48a' },
  moss: { grass: '#6da879', light: '#a9d092', soil: '#896850', rock: '#3b4651', water: '#41c5e4', plant: '#e1df90' },
  amber: { grass: '#c39d57', light: '#e4c27b', soil: '#a16b51', rock: '#563e48', water: '#3ac9ce', plant: '#e7e6a3' },
  jade: { grass: '#48a68a', light: '#81d6a9', soil: '#7a6553', rock: '#363f52', water: '#42c8f0', plant: '#bcf4bd' },
};

// Rectangles are inclusive: [left, near, right, far]. Earthworks add a height as the fifth value.
export const LEVELS = [
  { name: 'First Furrow', palette: 'fern', seed: 16, earth: [[1, 1, 3, 2, 1], [7, 2, 9, 3, 1], [7, 2, 8, 2, 2], [2, 7, 3, 8, 1]], goals: [
    { tool: 'dig', area: [5, 4, 7, 4], at: -1, count: 3, label: 'Dig the marked trench' },
  ] },
  { name: 'Bank Builder', palette: 'amber', seed: 7, earth: [[4, 3, 7, 5, -1]], goals: [
    { tool: 'build', area: [4, 6, 7, 6], at: 1, count: 4, label: 'Raise the marked bank' },
  ] },
  { name: 'Mirror Pond', palette: 'jade', seed: 8, earth: [[4, 3, 7, 6, -1]],
    pools: [[4, 3, 4, 3, 0.45]], goals: [
      { tool: 'water', area: [4, 3, 7, 6], count: 8, label: 'Flood the pond bed' },
    ] },
  { name: 'Hopper Meadow', palette: 'moss', seed: 36, earth: [[4, 3, 8, 6, 1], [1, 4, 2, 7, -1]],
    pools: [[1, 4, 2, 7, 0.7]], goals: [
      { tool: 'spawn', area: [4, 3, 8, 6], count: 3, label: 'Settle hoppers in the meadow' },
    ] },
  { name: 'Canal Cut', palette: 'fern', seed: 42, earth: [[3, 4, 8, 4, 1], [2, 3, 2, 5, -1], [9, 3, 9, 5, -1]],
    pools: [[2, 3, 2, 5, 0.75]], goals: [
      { tool: 'dig', area: [3, 4, 8, 4], at: -1, count: 6, label: 'Cut a channel across the ridge' },
      { tool: 'water', area: [8, 4, 9, 5], count: 3, label: 'Fill the far end of the canal' },
    ] },
  { name: 'High Ground', palette: 'amber', seed: 66, earth: [[3, 3, 8, 6, -1], [4, 4, 7, 5, 0]],
    pools: [[3, 3, 8, 6, 0.6]], goals: [
      { tool: 'build', area: [5, 4, 7, 5], at: 2, count: 5, label: 'Build a raised island' },
      { tool: 'spawn', area: [5, 4, 7, 5], count: 4, label: 'Settle hoppers on dry ground' },
    ] },
  { name: 'Twin Basins', palette: 'jade', seed: 15, earth: [[2, 3, 4, 6, -1], [7, 3, 9, 6, -1]], goals: [
    { tool: 'water', area: [2, 3, 4, 6], count: 8, label: 'Fill the west basin' },
    { tool: 'water', area: [7, 3, 9, 6], count: 8, label: 'Fill the east basin' },
    { tool: 'build', area: [5, 3, 6, 6], at: 1, count: 6, label: 'Raise the divider' },
  ] },
  { name: 'Terrace Works', palette: 'moss', seed: 52, earth: [[2, 2, 9, 7, 1], [5, 3, 8, 6, 0]], goals: [
    { tool: 'dig', area: [5, 3, 8, 6], at: -1, count: 10, label: 'Excavate the lower terrace' },
    { tool: 'water', area: [5, 3, 8, 6], count: 8, label: 'Flood the lower terrace' },
    { tool: 'spawn', area: [2, 2, 4, 7], count: 5, label: 'Settle hoppers on the upper terrace' },
  ] },
  { name: 'Wetland Reserve', palette: 'fern', seed: 71, earth: [[3, 2, 8, 7, -1], [5, 4, 6, 5, 1]],
    pools: [[3, 2, 4, 7, 0.5]], goals: [
      { tool: 'water', area: [3, 2, 8, 7], count: 19, label: 'Spread water across the reserve' },
      { tool: 'build', area: [5, 4, 6, 5], at: 2, count: 4, label: 'Raise the nesting island' },
      { tool: 'spawn', area: [5, 4, 6, 5], count: 6, label: 'Settle a colony on the island' },
  ] },
  { name: 'The Living Basin', palette: 'jade', seed: 27, earth: [[2, 2, 9, 7, 1], [4, 3, 7, 6, 0]], goals: [
    { tool: 'dig', area: [4, 3, 7, 6], at: -2, count: 12, label: 'Dig the deep lake bed' },
    { tool: 'water', area: [4, 3, 7, 6], count: 11, label: 'Fill the lake bed' },
    { tool: 'build', area: [3, 3, 3, 6], at: 3, count: 4, label: 'Raise the western ridge' },
    { tool: 'spawn', area: [8, 3, 9, 6], count: 7, label: 'Settle hoppers along the east shore' },
  ] },
];

export const FREE_PLAY = {
  name: 'Free Play', palette: 'fern', seed: 12,
  earth: [[2, 2, 4, 4, 1], [7, 3, 9, 6, -1], [3, 6, 5, 7, 1]],
  pools: [[7, 3, 9, 6, 0.48]], goals: [],
};

export const DEMO = {
  ...FREE_PLAY, seed: 81,
  earth: [[1, 1, 4, 3, 1], [2, 1, 3, 2, 2], [6, 2, 9, 6, -1], [7, 3, 8, 5, -2], [3, 7, 5, 8, 1]],
  pools: [[6, 2, 9, 6, 1], [7, 3, 8, 5, 2]],
};
