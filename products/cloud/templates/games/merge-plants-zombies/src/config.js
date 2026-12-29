export const VIEW = { width: 432, height: 768 };
export const FIELD = {
  left: 24, top: 401, cellWidth: 96, cellHeight: 61, lanes: 4, rows: 3,
  entry: 184, gate: 597,
};
export const RULES = {
  maxRank: 4, lives: 5, openingSun: 90, waveBonus: 24,
  sunInterval: 2.8, sunIncome: 10, openingDelay: 3.2, intermission: 4.5,
  rankPower: [1, 2.2, 4.8, 10.4],
};
export const PLANTS = {
  pea: { name: 'Pea', cost: 35, color: '#bcec59', shade: '#367d35', damage: 15, interval: .75 },
  sun: { name: 'Sunflower', cost: 40, color: '#ffd05a', shade: '#b76227', damage: 8, interval: 1.15, income: 8 },
  frost: { name: 'Frost', cost: 50, color: '#91edff', shade: '#387ba6', damage: 13, interval: .94, slow: .55 },
};
export const ENEMIES = {
  a: { name: 'Drifter', hp: 48, speed: 27, color: '#a9ce82', coat: '#8f669c', points: 60 },
  b: { name: 'Skipper', hp: 38, speed: 45, color: '#d1db83', coat: '#bc6949', points: 75 },
  c: { name: 'Buckethead', hp: 132, speed: 23, color: '#9abb93', coat: '#657889', points: 120 },
  d: { name: 'Yard Giant', hp: 340, speed: 18, color: '#9ccc9b', coat: '#885b70', points: 350 },
};

// Each pair specifies an enemy and its lane. Each row is a wave.
export const LEVELS = [
  { name: 'First Sprouts', spacing: 2.8, pressure: .85, waves: ['a2 a3 a2 a1', 'a4 a3 b2 a1 a4', 'a1 b4 a2 a3 b1 a4'] },
  { name: 'Fence Hoppers', spacing: 2.4, pressure: .94, waves: ['a1 b2 a4 a3 b1', 'b4 a2 b3 a1 b2 a4', 'a3 b1 c4 b3 a2 b4 a1'] },
  { name: 'Tin Can Alley', spacing: 2.3, pressure: 1, waves: ['a3 c2 a4 b1 a2', 'c1 a4 b3 c4 a2 b1', 'c2 b4 c3 a1 b2 c1 b4 a3'] },
  { name: 'Crosswind Row', spacing: 2.05, pressure: 1.05, waves: ['b1 b4 a2 a3 c2 b4', 'c1 b3 b2 c4 b1 a2 b3', 'b4 c3 b1 c2 b4 c1 b3 c4'] },
  { name: 'The Big Stomp', spacing: 2, pressure: 1.09, waves: ['b2 a3 c1 b4 a2 c3', 'c4 b1 c2 b3 c1 b4 b2', 'd3 b1 c4 b2 c3 b4 c1 b2'] },
  { name: 'After the Rain', spacing: 1.85, pressure: 1.13, waves: ['c1 b2 c3 b4 b2 c4', 'b1 c2 b3 c4 b1 c3 b4 c1', 'd4 c2 b3 c1 b4 c3 d2 b1 c4'] },
  { name: 'Twilight Swarm', spacing: 1.65, pressure: 1.19, waves: ['b3 b1 c4 b2 c3 b1 c2', 'c2 b4 c1 b3 d4 b2 c3 b1', 'b1 d3 b4 c2 c4 b2 d1 c3 b4 c1'] },
  { name: 'Midnight March', spacing: 1.55, pressure: 1.24, waves: ['c2 c3 b1 c4 b2 d3 b4', 'd1 b3 c4 b2 d4 c1 b3 c2 b4', 'c4 d2 c3 b1 d4 c2 b3 d1 c4 b2'] },
  { name: 'Bramble Siege', spacing: 1.42, pressure: 1.31, waves: ['c4 b2 d1 c3 b4 d2 c1 b3', 'c1 d4 b3 c2 d3 b2 c4 b1 d2', 'd1 d4 c2 b3 d2 c1 b4 d3 c4 b2 c3'] },
  { name: 'Last Light', spacing: 1.3, pressure: 1.38, waves: ['d2 c1 b4 d3 c4 b1 c2 d4', 'd4 c3 d1 b2 c4 d3 b1 c2 d2 b4', 'd1 d2 d3 d4 c1 b2 c3 b4 d1 d4 c2 c3'] },
];

export const laneX = lane => FIELD.left + (lane + .5) * FIELD.cellWidth;
export const rowY = row => FIELD.top + (row + .5) * FIELD.cellHeight;
export const cellIndex = (lane, row) => row * FIELD.lanes + lane;
