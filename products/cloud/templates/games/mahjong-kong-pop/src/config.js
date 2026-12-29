export const TABLE = { width: 420, height: 746, cols: 6, rows: 5 };
export const RULES = {
  points: { Chow: 120, Pong: 180, Kong: 360 },
  streakSeconds: 9,
  maxCombo: 5,
  timeBonus: 5,
  hints: 3,
};

export const INK = {
  jade: '#193e35', green: '#24735e', deep: '#0e3028',
  ivory: '#fff5db', gold: '#ffd286', red: '#bd513e',
  blue: '#2f6079', bamboo: '#267053',
};

export const SUITS = ['Dots', 'Bamboo', 'Characters'];
export const RANKS = '一二三四五六七八九';

// Each group is an authored meld. D, B and C are the three numbered suits.
export const LEVELS = [
  { name: 'First Light', seconds: 85, seed: 41, groups: ['D123', 'B555', 'C4444'] },
  { name: 'Porcelain Lane', seconds: 82, seed: 9, groups: ['D456', 'C234', 'B777', 'D9999'] },
  { name: 'Bamboo Court', seconds: 80, seed: 61, groups: ['B123', 'B345', 'D666', 'C7777', 'C789'] },
  { name: 'Jade Terrace', seconds: 77, seed: 102, groups: ['D234', 'D456', 'B678', 'C333', 'B2222', 'C567'] },
  { name: 'Crimson Gate', seconds: 74, seed: 21, groups: ['C123', 'C234', 'C345', 'D444', 'D5555', 'B678'] },
  { name: 'Moon Pavilion', seconds: 72, seed: 55, groups: ['B123', 'B234', 'B345', 'B456', 'D111', 'C9999', 'D567'] },
  { name: 'Silk Market', seconds: 69, seed: 89, groups: ['D123', 'D234', 'D345', 'D456', 'C456', 'C567', 'B8888'] },
  { name: 'Lantern Hall', seconds: 66, seed: 39, groups: ['C123', 'C234', 'C345', 'C456', 'B222', 'B234', 'D7777', 'D456'] },
  { name: 'Golden Dragon', seconds: 63, seed: 31, groups: ['B123', 'B234', 'B345', 'B456', 'D234', 'D345', 'D456', 'C8888', 'C123'] },
  { name: 'Imperial Table', seconds: 60, seed: 15, groups: ['D123', 'D234', 'D345', 'D456', 'B456', 'B567', 'B678', 'C2222', 'C789'] },
];
