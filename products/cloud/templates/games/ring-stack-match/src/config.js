export const VIEW = {
  width: 390,
  minHeight: 694,
  maxHeight: 844,
  maxScale: 1.22,
  board: 336,
  gap: 9,
  radii: [12, 26, 39],
};

export const COLORS = {
  v: { name: 'Violet', light: '#f0d6ff', glow: '#b578ff', shade: '#532481' },
  c: { name: 'Cyan', light: '#c4ffff', glow: '#48e9ff', shade: '#12617b' },
  l: { name: 'Lime', light: '#f2ffc2', glow: '#c8f86c', shade: '#537723' },
  p: { name: 'Pink', light: '#ffe0f0', glow: '#ff79b4', shade: '#8c275e' },
  a: { name: 'Amber', light: '#fff2c7', glow: '#ffbc60', shade: '#935025' },
};

export const RULES = {
  boardSize: 3,
  slots: 3,
  pointsPerRing: 100,
  linkBonus: 150,
  streakBonus: 100,
};

// Board cells run left to right, top to bottom. Strings list small, medium,
// and large slots. A dot leaves a slot empty. Supply strings use the same format.
export const STAGES = [
  {
    name: 'First Light', goal: 6, turns: 10, colors: 'vc',
    tip: 'Match a color across three pegs. Ring size can vary.',
    board: ['v..', '.v.', '...', '...', '...', '...', '..c', '...', 'c..'],
    supply: ['..v', '.c.', 'v..'],
  },
  {
    name: 'Inner Circle', goal: 9, turns: 10, colors: 'vcl',
    tip: 'Three rings of one color on a single peg also clear.',
    board: ['...', '...', 'l..', '...', 'vv.', '.l.', '...', '...', '..c'],
    supply: ['..v', '..l', 'c..', '.c.', '..c'],
  },
  {
    name: 'Cross Current', goal: 9, turns: 9, colors: 'vcp',
    tip: 'A center drop can complete a row and a column.',
    board: ['p..', '..v', '...', '.v.', '.c.', 'v..', '...', 'v..', '..p'],
    supply: ['..v', '.p.', '..c', 'c..', '.c.'],
  },
  {
    name: 'Prism Shift', goal: 10, turns: 9, colors: 'vclp',
    tip: 'A two-ring piece needs both of its slots to be free.',
    board: ['v..', '...', '..c', '...', '...', '...', 'p..', '...', '.v.'],
    supply: ['.vc', 'c..', '.p.', '..p', 'l..', '.l.', '..l'],
  },
  {
    name: 'Twin Signal', goal: 12, turns: 9, colors: 'vcla',
    tip: 'Build two color matches with a single piece.',
    board: ['v..', '.c.', '...', '..v', '...', 'c..', 'l..', '...', '..l'],
    supply: ['vc.', '.l.', 'a..', '.a.', '..a'],
  },
  {
    name: 'Afterglow', goal: 13, turns: 9, colors: 'vclp',
    tip: 'Clear on consecutive drops to raise your streak.',
    board: ['..v', '..c', '..l', '...', '.v.', '...', 'l..', 'c..', '...'],
    supply: ['vc.', '..l', 'v..', '.p.', 'p..', '..p'],
  },
  {
    name: 'Phase Lock', goal: 14, turns: 8, colors: 'vclpa',
    tip: 'Watch the next piece before filling the last open slot.',
    board: ['pa.', 'v..', '..c', '..v', '...', '.v.', 'c..', '..v', '.pl'],
    supply: ['cv.', 'p..', '..l', 'l..', '.l.'],
  },
  {
    name: 'Spectral Relay', goal: 15, turns: 8, colors: 'vclpa',
    tip: 'A full three-ring piece needs a completely empty peg.',
    board: ['v.c', '...', '..a', 'p..', '...', '..p', 'a..', '...', '.vc'],
    supply: ['vac', '.p.', 'l..', '.l.', '..l', 'p..', '..p'],
  },
  {
    name: 'Event Horizon', goal: 16, turns: 8, colors: 'vclpa',
    tip: 'Keep the middle open when two diagonals are in reach.',
    board: ['v.p', '..l', 'c.a', '.p.', '...', 'p..', '.c.', 'l..', '.va'],
    supply: ['vcp', '.la', 'a..', '.a.', '..a'],
  },
  {
    name: 'Supernova', goal: 20, turns: 8, colors: 'vclpa',
    tip: 'One precise drop can light up the entire board.',
    board: ['va.', '.p.', 'c.l', 'p..', '...', '..p', '.cl', '..p', '.vl'],
    supply: ['vcp', 'l..', '.l.', '..l', 'a..', '.a.', '..a'],
  },
];
