export const VIEW = { width: 390, height: 694 };
export const RING = { x: 195, y: 359, rx: 78, ry: 112, frenzyScale: 1.22 };
export const LANES = [276, 317, 359, 400, 442];
export const TIMING = { grabLock: .31, stun: .78, frenzy: 7, streakGoal: 5, maxFrame: .04 };

export const PALETTE = {
  deep: '#063e4d',
  shallow: '#48cdc2',
  foam: '#e6fff8',
  mint: '#a6ffd7',
  gold: '#ffdc83',
  shock: '#d7abff',
};

export const SPECIES = {
  trout: { name: 'Silver Trout', points: 100, speed: 1, size: 30, colors: ['#e8f9d8', '#77c1b4', '#375e65'], weight: 44 },
  crab: { name: 'Red Crab', points: 140, speed: .73, size: 24, colors: ['#ffd19a', '#ed745e', '#982e36'], weight: 18 },
  salmon: { name: 'Darting Salmon', points: 180, speed: 1.38, size: 27, colors: ['#ffe4b8', '#efa689', '#9b4964'], weight: 22 },
  koi: { name: 'Golden Koi', points: 320, speed: 1.13, size: 32, colors: ['#fff3b2', '#f7b741', '#c66121'], weight: 10 },
  eel: { name: 'Electric Eel', points: 0, speed: 1.17, size: 32, colors: ['#e2c7ff', '#826ab6', '#443568'], weight: 0 },
  treasure: { name: 'Sunken Treasure', points: 500, speed: .73, size: 20, colors: ['#fff2ac', '#edb75a', '#8c563a'], weight: 6 },
};

export const MODES = [
  { name: 'Classic', speed: 1, seconds: 0, points: 1 },
  { name: 'Rush', speed: 1.22, seconds: -4, points: 1.5 },
];

// Haul counts fish and crabs. Course changes each stage's weather tint and current.
export const COURSES = [
  { name: 'Crystal Run', tint: '#16cbb3', current: 1, direction: 1 },
  { name: 'Amber Bend', tint: '#e4a353', current: .93, direction: -1 },
  { name: 'Moonwater', tint: '#698bef', current: 1.08, direction: -1 },
];

export const STAGES = [
  { name: 'Pebble Shoal', goal: 7, seconds: 29, interval: 1.06, speed: 78, eel: 0, lead: ['trout', 'crab', 'salmon', 'koi'] },
  { name: 'Willow Run', goal: 9, seconds: 30, interval: .99, speed: 84, eel: 4, lead: ['crab', 'trout', 'eel', 'salmon'] },
  { name: 'Glasswater', goal: 11, seconds: 32, interval: .94, speed: 92, eel: 7, lead: ['salmon', 'trout', 'crab', 'koi'] },
  { name: 'Copper Bend', goal: 13, seconds: 34, interval: .88, speed: 101, eel: 9, lead: ['crab', 'koi', 'salmon', 'eel'] },
  { name: 'Silver Falls', goal: 15, seconds: 36, interval: .82, speed: 111, eel: 11, lead: ['salmon', 'treasure', 'eel', 'trout'] },
  { name: 'Koi Crossing', goal: 17, seconds: 37, interval: .76, speed: 121, eel: 14, lead: ['koi', 'salmon', 'crab', 'eel'] },
  { name: 'Thunder Pool', goal: 20, seconds: 39, interval: .70, speed: 132, eel: 18, lead: ['trout', 'eel', 'salmon', 'koi'] },
  { name: 'Whitewater', goal: 23, seconds: 41, interval: .65, speed: 146, eel: 21, lead: ['salmon', 'koi', 'eel', 'treasure'] },
  { name: 'Eel Narrows', goal: 26, seconds: 43, interval: .59, speed: 159, eel: 27, lead: ['koi', 'eel', 'salmon', 'eel'] },
  { name: 'Golden Rapids', goal: 30, seconds: 46, interval: .54, speed: 174, eel: 30, lead: ['koi', 'salmon', 'eel', 'koi'] },
];
