export const VIEW = { width: 405, height: 720 };
export const TRAY = { left: 20, right: 385, top: 171, floor: 640, radius: 23.2 };
export const RULES = {
  step: 1 / 120,
  gravity: 990,
  bounce: 0.43,
  linkGap: 5.5,
  minGroup: 3,
  maxChain: 3,
  settleTime: 0.86,
  refillInterval: 0.07,
  refillDelay: 0.14,
};
export const PALETTE = {
  R: { light: '#ffd1bb', mid: '#ff776e', base: '#de425b', dark: '#8e2148', symbol: 'heart' },
  Y: { light: '#fffbd2', mid: '#ffde72', base: '#f8aa34', dark: '#a8501d', symbol: 'sun' },
  G: { light: '#eaffcf', mid: '#a5ef72', base: '#4bc883', dark: '#18715a', symbol: 'leaf' },
  B: { light: '#dffbff', mid: '#6ae8ff', base: '#26a7e1', dark: '#225099', symbol: 'wave' },
  P: { light: '#ffecff', mid: '#e7a0ff', base: '#a65be2', dark: '#633199', symbol: 'gem' },
};

// Rows read from the top of the tray to the floor. Each letter refers to a palette color.
export const LEVELS = [
  { name: 'First Splash', moves: 5, goal: 24, chain: 4, rows: [
    'BBRRGYY', 'BRRRGGY', 'GGBBYYR', 'GYBBYRR', 'YYYGGGR', 'RRRGGBB',
  ] },
  { name: 'Sunny Banks', moves: 5, goal: 30, chain: 4, rows: [
    'YGRRBBG', 'YYRBBGG', 'GRRYGBB', 'GGYYGBR', 'RYBBBRR', 'RRGGGYY',
  ] },
  { name: 'Coral Steps', moves: 6, goal: 36, chain: 4, rows: [
    'PPRBBYY', 'PGRBBYG', 'GGPRRYG', 'BRPPRGG', 'BBYPRRY', 'YBYGGRR',
  ] },
  { name: 'Hidden Cove', moves: 6, goal: 39, chain: 5, rows: [
    'RYPBBGR', 'RYPBGGR', 'YBPPYGG', 'YYGGBPR', 'BBGRBPR', 'BPRRYPP', 'GGRYYBG',
  ] },
  { name: 'Tide Pools', moves: 7, goal: 45, chain: 5, rows: [
    'GGRYPBB', 'RGBYPPB', 'RRBGRYG', 'YPBGYYG', 'YPPYGBR', 'BBYYGRP', 'BBGGGRR',
  ] },
  { name: 'Sea Glass', moves: 8, goal: 48, chain: 5, rows: [
    'BBGPRYG', 'BRGPPYY', 'RRYGBBG', 'PYRGBRG', 'PPYYPRB', 'GBBRPRR', 'GBYGGYP',
  ] },
  { name: 'High Tide', moves: 9, goal: 54, chain: 5, rows: [
    'YGBRPYG', 'YYBRPBG', 'RRGBYBB', 'PGRBYGP', 'PGBGGRP', 'BBYRRPG', 'GYPPYGG',
  ] },
  { name: 'Moon Lagoon', moves: 11, goal: 57, chain: 5, rows: [
    'PRGYBBG', 'PPGYRBG', 'YBRPRYY', 'YBBPRGG', 'GPGRRBP', 'GPRYYBP', 'RRYGGBP',
  ] },
  { name: 'Island Current', moves: 9, goal: 60, chain: 5, rows: [
    'YBGRYPB', 'YBGRPPG', 'RYBBYPG', 'RGGPBRY', 'YPRPBRR', 'BPGRYYB', 'BPGGYPB',
  ] },
  { name: 'Paradise Surge', moves: 10, goal: 66, chain: 5, rows: [
    'PGYBRGP', 'PGRBGGP', 'YBBRYBR', 'YBGPYRR', 'GBPPGYY', 'RBYYGBP', 'RRBGGPP',
  ] },
];
