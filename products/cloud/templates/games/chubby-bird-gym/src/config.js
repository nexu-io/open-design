export const FIELD = { width: 390, height: 694 };
export const BOARD = { columns: 5, rows: 4, x: 23, y: 398, width: 344, height: 208, gap: 5 };
export const STORAGE_SLOT = 'chubby-bird-gym.v2';

export const PALETTE = {
  ink: '#233f38', muted: '#4c6b59', cream: '#fff8e5', mint: '#b3e5b6',
  leaf: '#2b7054', gold: '#ffc864', peach: '#f6a485', plum: '#775575',
  sky: ['#fff1d1', '#bce3e8', '#93c9a2'],
};

export const GEAR = [
  { name: 'Water bottle', color: '#6fc6d6', shade: '#368290', light: '#ccf4ea' },
  { name: 'Gym towel', color: '#f6a2ae', shade: '#b85f7e', light: '#ffe1db' },
  { name: 'Dumbbells', color: '#a291dc', shade: '#6854a0', light: '#e6dbff' },
  { name: 'Kettlebell', color: '#f5ad67', shade: '#ad6443', light: '#ffe6a8' },
  { name: 'Step bench', color: '#7fc58b', shade: '#3c7d65', light: '#d0eda8' },
  { name: 'Treadmill', color: '#6ba998', shade: '#305c57', light: '#d2eee1' },
];

export const GUESTS = [
  { name: 'Pip', body: '#ffd878', shade: '#e69554', light: '#fff5c2', band: '#ec816b' },
  { name: 'Mochi', body: '#fff0d4', shade: '#e3ad9d', light: '#fffdf0', band: '#a29bda' },
  { name: 'Bean', body: '#c5df98', shade: '#7dab7e', light: '#edf6be', band: '#6caaad' },
  { name: 'Peaches', body: '#f5b6a5', shade: '#d98b88', light: '#ffedce', band: '#f6d77a' },
  { name: 'Biscuit', body: '#dfc8ed', shade: '#a483b3', light: '#f5e4ff', band: '#e4a483' },
];

// Each order lists its gear rank and star reward. Starting gear is placed at the listed cell indices.
export const LEVELS = [
  { name: 'First Stretch', upgrade: 'Stretch Corner', time: 160, supply: 0, theme: '#f6bb91',
    orders: [[0, 1], [1, 2], [2, 3]], seed: { 0: 0, 1: 0, 4: 1, 7: 0, 8: 0, 12: 1, 18: 0 } },
  { name: 'Towel Club', upgrade: 'Towel Station', time: 150, supply: 0, theme: '#f2b1bd',
    orders: [[1, 2], [1, 2], [2, 4]], seed: { 1: 1, 3: 0, 5: 1, 8: 0, 11: 0, 16: 1 } },
  { name: 'Little Lifters', upgrade: 'Weights Rack', time: 145, supply: 0, theme: '#c9b6ec',
    orders: [[2, 3], [1, 2], [3, 5]], seed: { 0: 2, 4: 1, 6: 1, 9: 0, 10: 2, 14: 1, 18: 0 } },
  { name: 'Peach Power', upgrade: 'Strength Corner', time: 140, supply: 1, theme: '#ffd0a0',
    orders: [[2, 3], [3, 5], [2, 3], [1, 2]], seed: { 1: 2, 3: 1, 6: 1, 10: 2, 13: 3, 15: 1, 19: 2 } },
  { name: 'Spring Steps', upgrade: 'Step Studio', time: 135, supply: 1, theme: '#c7df93',
    orders: [[3, 5], [2, 3], [4, 7], [2, 3]], seed: { 0: 2, 2: 1, 5: 3, 7: 2, 9: 1, 11: 2, 17: 3 } },
  { name: 'Cardio Club', upgrade: 'First Treadmill', time: 130, supply: 2, theme: '#a4d9bd',
    orders: [[3, 5], [4, 7], [5, 9], [2, 3]], seed: { 1: 3, 3: 2, 4: 4, 5: 2, 10: 3, 13: 2, 17: 4 } },
  { name: 'Sunbeam Spin', upgrade: 'Cardio Lounge', time: 125, supply: 2, theme: '#f4cd82',
    orders: [[4, 7], [3, 5], [5, 9], [3, 5]], seed: { 0: 3, 2: 4, 6: 3, 8: 2, 10: 2, 12: 4, 14: 3, 18: 2 } },
  { name: 'Cloud Circuit', upgrade: 'Cloud Studio', time: 120, supply: 2, theme: '#a9cfe5',
    orders: [[5, 9], [3, 5], [4, 7], [4, 7], [2, 3]], seed: { 0: 4, 2: 3, 3: 4, 6: 2, 9: 3, 11: 2, 16: 2, 19: 3 } },
  { name: 'Feather Fest', upgrade: 'Twin Treadmills', time: 115, supply: 2, theme: '#e2add1',
    orders: [[5, 9], [4, 7], [3, 5], [5, 9], [3, 5]], seed: { 1: 5, 2: 3, 4: 2, 6: 4, 7: 2, 9: 3, 10: 4, 15: 3, 18: 2 } },
  { name: 'Golden Hour', upgrade: 'Dream Gym', time: 110, supply: 2, theme: '#ffe098',
    orders: [[4, 7], [5, 9], [5, 9], [4, 7], [5, 9]], seed: { 0: 4, 2: 3, 3: 2, 5: 4, 7: 3, 9: 2, 11: 3, 13: 5, 15: 4, 19: 2 } },
];
