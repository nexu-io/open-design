export const PALETTES = {
  mint: { ink: '#104d48', base: '#21ae97', light: '#a0ffe0', glow: '#54ffc7' },
  orchid: { ink: '#552052', base: '#c6409c', light: '#ffd0ef', glow: '#ff63cd' },
  violet: { ink: '#3e255e', base: '#805ad8', light: '#dfc2ff', glow: '#b285ff' },
  amber: { ink: '#62402a', base: '#ee874a', light: '#fff0b5', glow: '#ffb65e' },
  ice: { ink: '#1f3d69', base: '#4d87dc', light: '#cdefff', glow: '#77cfff' },
};

export const COLORS = Object.keys(PALETTES);

export const RULES = {
  startingLength: 18,
  minimumLength: 12,
  bodySpacing: 8,
  headRadius: 10,
  speed: 135,
  boostMultiplier: 1.65,
  boostDrain: 4.2,
  turnRate: 5.2,
  grid: 40,
  comboWindow: 1.25,
};

// Each sector has its own food patches, rival pressure, and length goal.
export const LEVELS = [
  { name: 'First Light', size: 1720, goal: 55, rivals: 5, food: 230, pace: .75, colors: ['mint', 'orchid'], patches: [[.58, .48], [.29, .28], [.72, .74]] },
  { name: 'Pink Current', size: 1770, goal: 66, rivals: 6, food: 236, pace: .79, colors: ['orchid', 'ice'], patches: [[.65, .50], [.52, .24], [.45, .78]] },
  { name: 'Prism Run', size: 1840, goal: 78, rivals: 7, food: 248, pace: .83, colors: ['violet', 'mint'], patches: [[.62, .37], [.34, .35], [.72, .71], [.31, .76]] },
  { name: 'Afterglow', size: 1900, goal: 90, rivals: 8, food: 255, pace: .86, colors: ['amber', 'orchid'], patches: [[.55, .23], [.56, .75], [.25, .48], [.79, .47]] },
  { name: 'Glass Junction', size: 1900, goal: 104, rivals: 9, food: 263, pace: .89, colors: ['ice', 'violet'], patches: [[.69, .32], [.69, .68], [.31, .32], [.31, .68]] },
  { name: 'Violet Drift', size: 1960, goal: 118, rivals: 10, food: 271, pace: .92, colors: ['violet', 'orchid'], patches: [[.74, .21], [.62, .39], [.36, .63], [.23, .79]] },
  { name: 'Heat Trace', size: 1960, goal: 132, rivals: 11, food: 283, pace: .95, colors: ['amber', 'mint'], patches: [[.78, .5], [.65, .5], [.36, .50], [.22, .5]] },
  { name: 'Crossfire', size: 2020, goal: 148, rivals: 12, food: 293, pace: .98, colors: ['orchid', 'amber'], patches: [[.76, .75], [.24, .25], [.24, .75], [.76, .25], [.52, .43]] },
  { name: 'Midnight Pulse', size: 2090, goal: 168, rivals: 13, food: 301, pace: 1.02, colors: ['ice', 'orchid'], patches: [[.62, .25], [.71, .55], [.53, .76], [.29, .62], [.30, .36]] },
  { name: 'Neon Crown', size: 2120, goal: 190, rivals: 14, food: 320, pace: 1.06, colors: ['amber', 'violet'], patches: [[.50, .24], [.76, .39], [.67, .71], [.33, .71], [.24, .39], [.52, .52]] },
];
