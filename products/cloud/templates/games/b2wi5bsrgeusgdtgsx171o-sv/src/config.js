export const WIDTH = 390;
export const FUSES = 3;
export const HIT_RADIUS = 39;
export const INTRO_TIME = 0.55;
export const HIT_GRACE = 0.15;
export const MAX_DT = 0.05;
export const STORAGE_SLOT = 'static.arcade.sound';

// Relay indices run clockwise from the top left.
export const RELAYS = [
  [119, 0.325], [271, 0.325], [310, 0.477],
  [271, 0.629], [119, 0.629], [80, 0.477],
];

export const PALETTE = {
  deep: '#06091b',
  ice: '#c0fcff',
  cyan: '#56e2ff',
  blue: '#447aff',
  violet: '#b774ff',
  pink: '#ff769a',
  amber: '#ffd08d',
};

export const LEVELS = [
  { name: 'First Contact', time: 2.60, tint: PALETTE.cyan, route: [0, 1, 2, 3, 4, 5, 0, 1] },
  { name: 'Live Wire', time: 2.30, tint: PALETTE.blue, route: [5, 2, 0, 3, 4, 1, 2, 5, 1] },
  { name: 'Double Coil', time: 2.05, tint: PALETTE.violet, route: [0, 3, 0, 3, 5, 2, 5, 2, 1, 4] },
  { name: 'Backfeed', time: 1.85, tint: PALETTE.cyan, route: [3, 2, 1, 0, 5, 4, 1, 4, 5, 0, 2] },
  { name: 'Blue Shift', time: 1.67, tint: PALETTE.blue, route: [2, 4, 0, 2, 5, 1, 3, 5, 2, 0, 4, 1] },
  { name: 'Ghost Current', time: 1.50, tint: PALETTE.violet, route: [5, 5, 0, 2, 2, 4, 1, 3, 3, 0, 4, 2] },
  { name: 'Ground Loop', time: 1.35, tint: PALETTE.cyan, route: [4, 5, 0, 1, 2, 3, 4, 2, 0, 5, 3, 1, 4] },
  { name: 'Arc Storm', time: 1.20, tint: PALETTE.violet, route: [1, 4, 2, 5, 3, 0, 5, 2, 4, 1, 0, 3, 2, 5] },
  { name: 'Overload', time: 1.04, tint: PALETTE.pink, route: [0, 5, 2, 1, 4, 3, 0, 2, 5, 4, 1, 3, 2, 0, 4] },
  { name: 'Blackout', time: 0.90, tint: PALETTE.amber, route: [5, 1, 3, 0, 4, 2, 1, 5, 3, 4, 0, 2, 5, 0, 3, 1] },
];
