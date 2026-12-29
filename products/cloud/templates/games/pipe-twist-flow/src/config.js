// Coordinates in a route are column and row, zero-based. Join routes at shared cells.
export const STAGES = [
  { name: 'First Flow', size: [4, 4], routes: ['00 10 11 21 22 12 13 23 33'], twists: { 10: 3, 21: 3, 23: 3 } },
  { name: 'Copper Bend', size: [4, 4], routes: ['00 01 02 12 11 10 20 30 31 21 22 23 33'], twists: { '01': 1, '02': 2, 11: 1, 20: 1, 31: 3, 22: 2 } },
  { name: 'Split Current', size: [4, 5], routes: ['00 01 11 21 31 32 33 34', '11 12 13 23 22 32', '21 20 30 31'], seed: 19 },
  { name: 'Return Line', size: [5, 5], routes: ['00 10 20 21 31 41 42 43 44', '10 11 12 22 23 33 43', '12 02 03 04 14 24 34 33', '20 30 40 41'], seed: 78 },
  { name: 'Twin Reservoirs', size: [5, 5], routes: ['00 10 11 21 20 30 40 41 42 32 33 43 44', '11 01 02 12 22 23 33', '02 03 04 14 24 23', '22 32', '24 34 44'], seed: 97 },
  { name: 'Cross Pressure', size: [5, 6], routes: ['00 01 11 21 20 30 40 41 42 32 33 34 44 45', '01 02 12 22 32', '11 10 20', '12 13 03 04 14 24 34', '14 15 25 35 45', '22 23 24', '33 43 44'], seed: 135 },
  { name: 'Deep Loop', size: [6, 6], routes: ['00 10 11 21 31 32 42 41 51 52 53 54 55', '10 20 30 40 50 51', '11 12 02 03 13 23 33 32', '13 14 24 34 44 54', '14 04 05 15 25 35 45 55', '23 22 21', '33 43 44'], seed: 160 },
  { name: 'Valve District', size: [6, 6], routes: ['00 01 11 12 22 32 31 41 51 52 53 43 44 54 55', '01 02 03 13 14 24 34 44', '11 10 20 30 31', '20 21 22 23 24', '30 40 50 51', '32 42 43', '14 04 05 15 25 24', '34 35 45 55'], seed: 42 },
  { name: 'Surge Basin', size: [6, 7], routes: ['00 10 20 21 22 32 42 41 51 52 53 54 55 56', '10 11 01 02 03 13 12 22', '20 30 40 50 51', '21 31 41', '42 43 33 23 13 14 04 05 15 25 24 34 44 54', '23 24', '05 06 16 26 36 46 56', '25 35 45 46', '33 34'], seed: 201 },
  { name: 'The Waterworks', size: [6, 7], routes: ['00 01 11 21 22 32 42 52 53 43 44 54 55 56', '01 02 12 22 23 33 43', '11 10 20 21 31 41 51 52', '20 30 40 50 51', '31 32 33 34 44', '02 03 13 23 24 14 04 05 15 25 35 45 55', '13 14', '24 34 35', '05 06 16 26 36 46 56', '25 26', '45 46'], seed: 232 },
];

export const DIRECTIONS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const SETTINGS = {
  maxStep: 0.05,
  pressureSeconds: [35, 50, 65, 80, 95, 115, 130, 145, 165, 180],
  chargeSeconds: 0.72,
  pointsPerPipe: 100,
  clearBonus: 500,
};

export const PALETTE = {
  background: ['#ebf8f1', '#b4cdc7', '#769990'],
  cabinet: ['#1d383b', '#0c1e22'],
  slot: ['#142d32', '#11262b'],
  dry: ['#c7dbd6', '#779a98', '#395659'],
  wet: ['#e6fff0', '#56f6bd', '#1d9675'],
  brass: ['#fff0ac', '#edb75e', '#9a5b2d'],
  shadow: '#071618',
  mint: '#66ffc7',
  amber: '#ffd18a',
};

export const MODES = { flow: 'Relaxed flow', pressure: 'Pressure trial' };
