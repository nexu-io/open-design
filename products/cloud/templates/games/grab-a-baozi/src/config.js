export const BOARD = {
  width: 360,
  height: 640,
  centerX: 180,
  centerY: 365,
  orbitX: 111,
  orbitY: 73,
  catchAngle: Math.PI / 2,
};

export const RULES = {
  windup: 0.095,
  recovery: 0.31,
  refill: 1.65,
  basePoints: 100,
  goldPoints: 175,
  perfectPoints: 40,
  streakPoints: 25,
  maxStreakBonus: 5,
  chiliPenalty: 1.5,
};

export const PALETTE = {
  cream: '#fff4ce',
  gold: '#ffd978',
  mint: '#c9f3a6',
  coral: '#ff9c80',
  ink: '#243e30',
};

export const TURN = Math.PI * 2;

export const LEVELS = [
  { name: 'First Steam',   goal: 5,  time: 24, slots: 5, speed: 0.91, window: 0.24, pulse: 0,    gold: 1, chili: 0 },
  { name: 'Lunch Rush',   goal: 7,  time: 25, slots: 6, speed: 1.07, window: 0.22, pulse: 0,    gold: 1, chili: 0 },
  { name: 'Golden Batch', goal: 8,  time: 25, slots: 6, speed: 1.2,  window: 0.21, pulse: 0.1,  gold: 2, chili: 0 },
  { name: 'Turnabout',    goal: 9,  time: 25, slots: 6, speed: -1.3, window: 0.20, pulse: 0.1,  gold: 1, chili: 0 },
  { name: 'Chili Special', goal: 10, time: 25, slots: 7, speed: 1.4,  window: 0.19, pulse: 0.14, gold: 1, chili: 1 },
  { name: 'Steam Surge',  goal: 11, time: 25, slots: 7, speed: 1.53, window: 0.18, pulse: 0.26, gold: 1, chili: 1 },
  { name: 'Wok This Way', goal: 12, time: 25, slots: 7, speed: -1.7, window: 0.17, pulse: 0.27, gold: 2, chili: 1 },
  { name: 'Two Peppers',  goal: 13, time: 25, slots: 8, speed: 1.79, window: 0.16, pulse: 0.25, gold: 1, chili: 2 },
  { name: 'Last Orders',  goal: 14, time: 23, slots: 8, speed: -1.95, window: 0.15, pulse: 0.30, gold: 2, chili: 2 },
  { name: 'Master of Steam', goal: 16, time: 23, slots: 8, speed: 2.15, window: 0.14, pulse: 0.35, gold: 2, chili: 2 },
];
