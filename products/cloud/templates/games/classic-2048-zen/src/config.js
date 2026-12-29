export const STORAGE_SLOT = 'classic-2048-zen.v2';
export const CELL_COUNT = 4;
export const FOUR_CHANCE = 0.10;
export const SLIDE_TIME = 0.108;
export const MAX_DELTA = 0.05;

export const STAGES = [
  { name: 'Classic', goal: 2048, hint: 'A fresh board every run', opening: null },
  { name: 'First Steps', goal: 32, hint: 'Start with room to experiment', opening: [
    0, 0, 0, 0, 0, 0, 2, 0, 4, 0, 2, 0, 8, 4, 0, 0,
  ] },
  { name: 'Meadow Path', goal: 64, hint: 'Build along the bottom edge', opening: [
    0, 2, 0, 0, 0, 4, 0, 0, 0, 8, 2, 0, 16, 8, 4, 0,
  ] },
  { name: 'Brook Bend', goal: 128, hint: 'Gather smaller tiles along one side', opening: [
    2, 0, 4, 0, 0, 8, 0, 2, 0, 16, 8, 0, 32, 16, 4, 0,
  ] },
  { name: 'Fern Hollow', goal: 256, hint: 'Keep a corner open for new tiles', opening: [
    0, 2, 4, 0, 2, 4, 8, 0, 0, 8, 16, 32, 0, 4, 32, 64,
  ] },
  { name: 'Stone Terraces', goal: 512, hint: 'Work upward from the two lower rows', opening: [
    0, 2, 4, 0, 4, 8, 0, 4, 16, 32, 16, 8, 128, 32, 64, 0,
  ] },
  { name: 'Evening Orchard', goal: 1024, hint: 'Make space between staggered rows', opening: [
    4, 0, 4, 2, 8, 16, 0, 8, 32, 64, 32, 16, 256, 128, 64, 0,
  ] },
  { name: 'Cloud Garden', goal: 2048, hint: 'Bring two long merge chains together', opening: [
    4, 2, 0, 4, 8, 16, 16, 8, 32, 32, 128, 64, 512, 256, 256, 0,
  ] },
  { name: 'Quiet Summit', goal: 4096, hint: 'Start with only one empty space', opening: [
    2, 4, 2, 0, 8, 16, 16, 8, 128, 256, 512, 512, 2048, 1024, 256, 128,
  ] },
  { name: 'Beyond the Hills', goal: 8192, hint: 'Clear a path across a full board', opening: [
    2, 4, 8, 8, 16, 32, 16, 4, 1024, 1024, 512, 256, 4096, 512, 256, 2048,
  ] },
];

export const TITLE_BOARD = [
  2, 4, 0, 32, 0, 8, 4, 64, 16, 0, 32, 128, 4, 16, 64, 256,
];

// Each tile has a highlight, face, bevel, and numeral color.
export const TILE_PALETTES = [
  ['#fffbef', '#f5eacd', '#c7b998', '#33453b'],
  ['#fff3cc', '#eed89c', '#c7a66d', '#4d432b'],
  ['#fce4b0', '#eabc76', '#b98951', '#523b26'],
  ['#ffd4ab', '#e8a077', '#b87559', '#513327'],
  ['#f4ba9d', '#d58b79', '#a75e55', '#442923'],
  ['#eac3b2', '#b97d74', '#8d584f', '#302421'],
  ['#dee9b1', '#abcc8b', '#769460', '#2b482e'],
  ['#b7d9a6', '#7eb388', '#527c60', '#1d392e'],
  ['#b4dbce', '#78b4a8', '#4a867f', '#193b37'],
  ['#8dc1ad', '#3d8070', '#265648', '#fff9df'],
  ['#ead7a2', '#b18949', '#7b5b31', '#2f2315'],
  ['#e4d2ed', '#ac91bd', '#775e89', '#33233b'],
  ['#e4ebb7', '#759a5e', '#435f3c', '#182d23'],
];
