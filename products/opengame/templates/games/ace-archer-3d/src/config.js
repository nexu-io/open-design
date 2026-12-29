export const ARENA = {
  halfWidth: 5.7,
  halfDepth: 8.2,
  playerRadius: 0.34,
  playerSpeed: 6.8,
  maxHealth: 100,
  arrowSpeed: 23,
  volleyInterval: 0.43,
  dodgeDeadzone: 0.13,
};

export const PALETTES = [
  { stone: 0x555364, trim: 0x8a7880, rune: 0xffb45f, shadow: 0x2a2439 },
  { stone: 0x505568, trim: 0x6a8293, rune: 0x75e6e7, shadow: 0x25263e },
  { stone: 0x585165, trim: 0x8a6f94, rune: 0xde8fff, shadow: 0x282038 },
  { stone: 0x68535b, trim: 0x987478, rune: 0xff775d, shadow: 0x392239 },
];

export const FOES = {
  slime: { name: 'Lantern Slime', hp: 29, radius: 0.52, speed: 1.25, cadence: 3.4, points: 100, color: 0x8be676 },
  skeleton: { name: 'Bone Archer', hp: 42, radius: 0.51, speed: 1.7, cadence: 2.65, points: 160, color: 0xf5d8ab },
  golem: { name: 'Spinning Golem', hp: 80, radius: 0.72, speed: 0.83, cadence: 3.0, points: 250, color: 0x97a3fa },
  sentinel: { name: 'The Amber Sentinel', hp: 290, radius: 1.05, speed: 0.78, cadence: 2.35, points: 850, color: 0xffb462 },
  sovereign: { name: 'The Hollow Crown', hp: 520, radius: 1.18, speed: 0.9, cadence: 2.0, points: 1600, color: 0xff7a83 },
};

export const SKILLS = [
  { id: 'multishot', name: 'Multishot', mark: '≡', detail: 'Loose one more forward arrow per volley.', max: 3 },
  { id: 'diagonal', name: 'Diagonal Arrows', mark: '⋔', detail: 'Add a widening pair of arrows to each volley.', max: 2 },
  { id: 'ricochet', name: 'Ricochet', mark: '↝', detail: 'Arrows jump from a hit to another foe.', max: 2 },
  { id: 'bounce', name: 'Bouncy Wall', mark: '◇', detail: 'Arrows reflect off the arena walls.', max: 2 },
  { id: 'piercing', name: 'Piercing', mark: '⇥', detail: 'Arrows pass through one more enemy.', max: 2 },
  { id: 'speed', name: 'Attack Speed Up', mark: '»', detail: 'Release volleys faster while standing still.', max: 3 },
];

export const MODES = {
  delve: { name: 'Delve', health: 1, enemyHealth: 1, enemyTempo: 1, recovery: 24 },
  relentless: { name: 'Relentless', health: 0.85, enemyHealth: 1.18, enemyTempo: 1.2, recovery: 14 },
};

// Enemy entries are [type, x, z]. Pillar entries are [x, z].
export const STAGES = [
  { name: 'Ember Gate', palette: 0, pillars: [[-4, -1], [4, -1]], enemies: [['slime', -3, -4], ['slime', 3, -4.7], ['slime', 0, -6.4]] },
  { name: 'The Bone Court', palette: 0, pillars: [[-2.7, -0.8], [2.7, -0.8]], enemies: [['skeleton', -3.7, -5.2], ['skeleton', 3.7, -5.2], ['slime', -1.4, -2.8], ['slime', 1.4, -2.8]] },
  { name: 'Glasswater Vault', palette: 1, pillars: [[-3.7, 1.5], [0, -2.3], [3.7, 1.5]], enemies: [['golem', 0, -5.8], ['slime', -4, -3.3], ['slime', 4, -3.3], ['skeleton', -3.9, -6], ['skeleton', 3.9, -6]] },
  { name: 'Amber Reliquary', palette: 0, pillars: [[-4.1, -3], [4.1, -3]], enemies: [['sentinel', 0, -5.3], ['slime', -3, -0.5], ['slime', 3, -0.5]] },
  { name: 'The Split Nave', palette: 1, pillars: [[-3.1, 2.1], [3.1, 2.1], [-2.6, -2.6], [2.6, -2.6]], enemies: [['golem', -3, -5.9], ['golem', 3, -5.9], ['skeleton', 0, -6.6], ['slime', -4, 0], ['slime', 4, 0]] },
  { name: 'Amethyst Ossuary', palette: 2, pillars: [[-4.2, 0], [0, -4.6], [4.2, 0]], enemies: [['skeleton', -4, -6.7], ['skeleton', 4, -6.7], ['skeleton', 0, -2.6], ['golem', -2.9, -2.1], ['golem', 2.9, -2.1], ['slime', 0, 0]] },
  { name: 'Twin Wardens', palette: 2, pillars: [[-3.5, -0.8], [3.5, -0.8]], enemies: [['sentinel', -3, -5.6], ['sentinel', 3, -5.6], ['skeleton', 0, -6.5]] },
  { name: 'Cinder Crossing', palette: 3, pillars: [[-2.6, 2.1], [2.6, 0], [-2.6, -3.4]], enemies: [['golem', -3.5, -5.7], ['golem', 3.5, -5.7], ['slime', -4.3, 1], ['slime', 4.3, 1], ['skeleton', 0, -6.6], ['skeleton', -4, -1.4], ['skeleton', 4, -1.4]] },
  { name: 'Throne Approach', palette: 3, pillars: [[-3.8, -3], [3.8, -3], [0, 0.9]], enemies: [['sentinel', 0, -6.4], ['golem', -2.2, -3.8], ['golem', 2.2, -3.8], ['skeleton', -4, -0.7], ['skeleton', 4, -0.7]] },
  { name: 'The Hollow Throne', palette: 3, pillars: [[-4.1, 1], [4.1, 1]], enemies: [['sovereign', 0, -5.1], ['golem', -3.6, -5.7], ['golem', 3.6, -5.7], ['skeleton', -4, -2], ['skeleton', 4, -2]] },
];

export const PILLAR_RADIUS = 0.46;
