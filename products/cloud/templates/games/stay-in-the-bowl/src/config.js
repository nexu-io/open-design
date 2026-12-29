export const BOARD = { width: 420, height: 760, center: 210, rim: 477, chute: 235, aimRange: 174 };
export const PHYSICS = {
  step: 1 / 120, gravity: 690, dropSpeed: 24, dropGap: 0.64,
  rimSegments: 36, iterations: 4, catchAge: 0.86, settleTime: 0.6,
  centerBonus: 35, catchScore: 100, maxCombo: 5,
};

export const PIECES = {
  amber: { shape: 'marble', radius: 18, mass: 1.12, bounce: 0.36, colors: ['#fff0a3', '#ffd35e', '#f48b35', '#8f341d'] },
  mint: { shape: 'marble', radius: 17, mass: 0.96, bounce: 0.4, colors: ['#dcfff0', '#71efce', '#229b9e', '#15465d'] },
  pink: { shape: 'bonbon', radius: 18, mass: 1, bounce: 0.25, colors: ['#fff1ed', '#ff9ab3', '#e35086', '#82275c'] },
  grape: { shape: 'gem', radius: 19, mass: 1.07, bounce: 0.3, colors: ['#f5d8ff', '#c994ff', '#7653dc', '#382675'] },
  lemon: { shape: 'star', radius: 19, mass: 0.87, bounce: 0.29, colors: ['#fff8c8', '#ffdb73', '#f8a544', '#aa4f2a'] },
  blue: { shape: 'bonbon', radius: 18, mass: 1.05, bounce: 0.27, colors: ['#e7faff', '#9adcff', '#5286e7', '#2a438f'] },
  plum: { shape: 'gem', radius: 23, mass: 1.65, bounce: 0.22, colors: ['#ffe3ed', '#ee8fb0', '#ad467b', '#602458'] },
  lime: { shape: 'star', radius: 16, mass: 0.74, bounce: 0.37, colors: ['#f1ffd0', '#c0ed75', '#69a048', '#345338'] },
};

// Each recipe sets the exact drop order, bowl silhouette, tilt and two time limits.
export const LEVELS = [
  { name: 'First Pour', radius: 148, depth: 108, swing: 0.11, tempo: 1.7, fill: 25, hold: 4, order: ['amber', 'pink', 'mint', 'grape', 'lemon'] },
  { name: 'Sugar Rush', radius: 143, depth: 105, swing: 0.19, tempo: 2.1, fill: 25, hold: 4.5, order: ['pink', 'blue', 'amber', 'pink', 'grape', 'mint'] },
  { name: 'Marble Waltz', radius: 142, depth: 103, swing: 0.24, tempo: 2.4, fill: 26, hold: 5, order: ['mint', 'amber', 'mint', 'lime', 'amber', 'lemon', 'blue'] },
  { name: 'Heavy Glaze', radius: 138, depth: 108, swing: 0.28, tempo: 2.05, fill: 27, hold: 5.5, order: ['plum', 'pink', 'plum', 'mint', 'grape', 'amber', 'blue'] },
  { name: 'Side to Side', radius: 141, depth: 99, swing: 0.36, tempo: 2.45, fill: 26, hold: 6, order: ['lemon', 'grape', 'pink', 'lime', 'plum', 'blue', 'mint', 'amber'] },
  { name: 'Candy Comet', radius: 134, depth: 104, swing: 0.36, tempo: 2.9, fill: 26, hold: 6, order: ['amber', 'lemon', 'plum', 'lime', 'grape', 'pink', 'blue', 'lemon', 'mint'] },
  { name: 'Narrow Glaze', radius: 124, depth: 115, swing: 0.40, tempo: 2.35, fill: 27, hold: 6.5, order: ['blue', 'plum', 'mint', 'grape', 'pink', 'amber', 'lime', 'plum', 'lemon'] },
  { name: 'Star Shower', radius: 135, depth: 107, swing: 0.43, tempo: 3.05, fill: 27, hold: 7, order: ['lime', 'lemon', 'grape', 'lemon', 'blue', 'plum', 'mint', 'pink', 'lime', 'amber'] },
  { name: 'Kiln Twist', radius: 129, depth: 111, swing: 0.46, tempo: 3.2, fill: 27, hold: 7.5, order: ['plum', 'amber', 'blue', 'lemon', 'plum', 'lime', 'pink', 'mint', 'grape', 'plum'] },
  { name: 'The Grand Bowl', radius: 136, depth: 110, swing: 0.50, tempo: 3.25, fill: 29, hold: 8, order: ['grape', 'plum', 'amber', 'lime', 'blue', 'lemon', 'plum', 'mint', 'pink', 'grape', 'plum'] },
];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const stageNumber = (index) => String(index + 1).padStart(2, '0');
