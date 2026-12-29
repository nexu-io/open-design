export const arena = {
  width: 400,
  height: 711,
  entry: 143,
  breach: 611,
  movement: { left: 67, right: 333, top: 414, bottom: 595 },
  squad: [{ x: -29, y: 19, color: 'lilac' }, { x: 29, y: 19, color: 'amber' }, { x: 0, y: 0, color: 'teal' }],
};

export const tuning = {
  core: 100,
  moveSpeed: 440,
  shotInterval: 0.35,
  autoRange: 342,
  focusDuration: 1.8,
  shieldDuration: 3.2,
  shieldCooldown: 12,
  comboWindow: 3.4,
  waveBreak: 2.25,
  shotSpeed: 750,
  startingPosition: { x: 200, z: 543 },
};

export const palette = {
  teal: ['#cafff6', '#61f3df', '#287f91', '#162941'],
  lilac: ['#eee1ff', '#c6a3ff', '#7154be', '#262044'],
  amber: ['#fff0bc', '#ffd38a', '#b46c4e', '#382539'],
  hostile: ['#ffe2e7', '#ff638d', '#a33e68', '#381d37'],
  steel: ['#dfeeff', '#8299be', '#394c70', '#151d36'],
};

export const modes = {
  standard: { health: 1, speed: 1, damage: 1, score: 1 },
  veteran: { health: 1.2, speed: 1.17, damage: 1.4, score: 1.5 },
};

export const robotTypes = {
  d: { hp: 3, speed: 53, radius: 14, sway: 12, color: 'hostile', score: 100, damage: 12 },
  s: { hp: 2, speed: 83, radius: 12, sway: 38, color: 'lilac', score: 125, damage: 10 },
  g: { hp: 6, speed: 44, radius: 19, sway: 9, color: 'amber', score: 200, damage: 20, fire: 2.6 },
  l: { hp: 9, speed: 36, radius: 22, sway: 17, color: 'hostile', score: 290, damage: 25, fire: 1.85 },
  b: { hp: 43, speed: 27, radius: 37, sway: 31, color: 'hostile', score: 1500, damage: 50, fire: 1.5 },
};

// Each character in a formation is a lane. A dot leaves that lane empty.
export const stages = [
  { name: 'First Contact', cadence: 1.65, waves: [['..d..', '.d.d.'], ['d...d', '..d..', '.s.s.'], ['.ddd.', 's...s', '..g..']] },
  { name: 'Ghost Lane', cadence: 1.5, waves: [['s...s', '.d.d.'], ['..s..', 's.d.s', '.d.d.'], ['ss.ss', '..g..', '.s.s.']] },
  { name: 'Iron Walk', cadence: 1.45, waves: [['.g.g.', '..d..'], ['d.g.d', '.s.s.', '..g..'], ['g...g', '.ddd.', '..l..']] },
  { name: 'Crossfire', cadence: 1.38, waves: [['g...s', 's...g', '..d..'], ['.g.s.', '..l..', '.s.g.'], ['s.l.s', '.d.d.', 'g...g']] },
  { name: 'Blackout', cadence: 1.28, waves: [['ss.ss', '..l..'], ['.s.s.', 'g...g', 's.d.s'], ['.l.g.', 'ss.ss', '.g.l.']] },
  { name: 'Heavy Metal', cadence: 1.22, waves: [['g.g.g', '..s..', '.d.d.'], ['l...l', '.s.s.', '..g..'], ['g.l.g', 's...s', '.g.g.']] },
  { name: 'Neon Siege', cadence: 1.17, waves: [['s.l.s', '.g.g.', 'd...d'], ['.l.l.', 's.g.s', '.d.d.'], ['l.s.g', '.l.l.', 'g.s.l']] },
  { name: 'Kill Switch', cadence: 1.13, waves: [['l.g.s', '.s.g.', 's.g.l'], ['s.l.s', 'g...g', '.l.l.'], ['.g.g.', '..b..', 's...s']] },
  { name: 'Red Protocol', cadence: 1.05, waves: [['.l.l.', 'ss.ss', '..g..'], ['g.l.g', 's.g.s', 'l...l'], ['g...g', '..b..', '.l.l.', 's...s']] },
  { name: 'Last Firewall', cadence: 0.98, waves: [['l.g.l', '.s.s.', 'g.l.g'], ['s.b.s', '.g.g.', 's...s'], ['.l.l.', 'g.b.g', 'ss.ss', '..l..']] },
];
