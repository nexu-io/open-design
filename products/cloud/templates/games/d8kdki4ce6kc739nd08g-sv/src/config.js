export const GAME_ID = 'd8kdki4ce6kc739nd08g-sv';
export const STORAGE_SLOT = 'mouse-snack-raid.best.v2';
export const VIEW = { width: 390, height: 693 };
export const ROUND_SECONDS = 40;
export const POINTS = { mouse: 2, crown: 10, decoy: -3 };
export const TARGET = {
  rise: 0.16, fall: 0.21, radiusX: 46,
  heights: { mouse: 71, crown: 84, decoy: 52 },
};
export const formatPoints = points => (points < 0 ? '−' : '+') + Math.abs(points);
export const HOLES = [303, 401, 499].flatMap(y => [84, 195, 306].map(x => ({ x, y })));

export const COLORS = {
  ink: '#132c32',
  cream: '#fff2ce',
  gold: '#ffd36a',
  mint: '#93f4cc',
  coral: '#ff897e',
  mouse: ['#d7d2fa', '#9d91d1', '#62568f'],
  royal: ['#ffe5bd', '#dca875', '#9f6c60'],
  sand: ['#ffe2a2', '#ecae6d', '#a55a38'],
  turf: ['#55c1a4', '#277f76', '#1a5555'],
};

// Pacing, simultaneous targets, and hole order change across the island.
export const STAGES = [
  { name: 'Coconut Cove', goal: 30, beat: 1.18, hold: 1.70, pair: 0, decoy: 0.14, trail: [4, 0, 8, 2, 6, 1, 3, 5, 7] },
  { name: 'Palm Path', goal: 38, beat: 1.10, hold: 1.58, pair: 7, decoy: 0.17, trail: [0, 1, 2, 5, 8, 7, 6, 3, 4] },
  { name: 'Mango Market', goal: 46, beat: 1.02, hold: 1.47, pair: 6, decoy: 0.19, trail: [3, 5, 1, 7, 4, 0, 8, 6, 2] },
  { name: 'Taffy Tide', goal: 54, beat: 0.94, hold: 1.36, pair: 5, decoy: 0.21, trail: [6, 3, 0, 1, 4, 7, 8, 5, 2] },
  { name: 'Cracker Cliffs', goal: 62, beat: 0.87, hold: 1.25, pair: 5, decoy: 0.23, trail: [0, 4, 8, 7, 1, 2, 4, 6, 5, 3] },
  { name: 'Guava Grotto', goal: 70, beat: 0.81, hold: 1.15, pair: 4, decoy: 0.25, trail: [4, 7, 5, 1, 3, 6, 2, 8, 0] },
  { name: 'Pretzel Pier', goal: 78, beat: 0.75, hold: 1.06, pair: 4, decoy: 0.27, trail: [2, 1, 0, 3, 4, 5, 8, 7, 6] },
  { name: 'Golden Lagoon', goal: 86, beat: 0.69, hold: 0.99, pair: 3, decoy: 0.28, trail: [0, 2, 8, 6, 4, 1, 5, 7, 3] },
  { name: 'Banana Bluff', goal: 94, beat: 0.63, hold: 0.92, pair: 3, decoy: 0.30, trail: [8, 4, 0, 2, 4, 6, 7, 5, 1, 3] },
  { name: 'King’s Hideout', goal: 104, beat: 0.58, hold: 0.84, pair: 2, decoy: 0.32, trail: [4, 0, 8, 1, 7, 2, 6, 3, 5] },
];
