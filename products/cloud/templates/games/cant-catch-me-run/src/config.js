export const FIELD = { width: 360, height: 640, left: 23, right: 337, top: 105, bottom: 566 };
export const RUN = {
  step: 1 / 120,
  maxFrame: 0.05,
  speed: 200,
  acceleration: 16,
  radius: 12,
  dashSpeed: 440,
  dashTime: 0.16,
  dashCooldown: 3.1,
  coinValue: 25,
  crashValue: 60,
  clearBonus: 200,
  comboTime: 3,
  shieldTime: 8,
  frostTime: 4,
  trapRadius: 100,
  trapFuse: 0.33,
  trapCooldown: 7,
  spawnGrace: 0.65,
  pickupPeriod: 5,
};

export const PALETTES = {
  meadow: { sky: '#78cddd', ground: '#168884', line: '#ceffe0', accent: '#e8ff90' },
  honey: { sky: '#f8d77e', ground: '#9a6746', line: '#ffeacd', accent: '#ffd877' },
  berry: { sky: '#f7a0bb', ground: '#974d75', line: '#ffd4ef', accent: '#ff99cc' },
  dusk: { sky: '#a6aaff', ground: '#495388', line: '#dce2ff', accent: '#b9adff' },
  mint: { sky: '#85efc4', ground: '#216d72', line: '#d3fff2', accent: '#8bffce' },
};

export const CRITTERS = {
  player: { top: '#fff2a5', base: '#ffbe4e', dark: '#e77a33', ink: '#67372d' },
  chomper: { top: '#ffe0d6', base: '#ff7e7b', dark: '#dc4f68', ink: '#6a2b47', speed: 93, radius: 14, steer: 2.9 },
  sprinter: { top: '#fff19e', base: '#ff9958', dark: '#dc5546', ink: '#713333', speed: 114, radius: 12, steer: 2 },
  scout: { top: '#e0d6ff', base: '#aa8df6', dark: '#7258c3', ink: '#402b72', speed: 103, radius: 13, steer: 2.35 },
};

// Each spawn pattern pairs an edge gate with a chaser type and repeats in order.
export const STAGES = [
  { name: 'Clover Yard', note: 'Wide turns and sleepy chompers.', seconds: 20, gap: 2.9, cap: 4, pace: 1, theme: 'meadow', traps: [[180, 324]], waves: [['NW', 'chomper'], ['SE', 'chomper'], ['NE', 'chomper'], ['SW', 'chomper']] },
  { name: 'Honey Bend', note: 'Invite the pack into a corner.', seconds: 23, gap: 2.65, cap: 5, pace: 1.04, theme: 'honey', traps: [[104, 248], [256, 425]], waves: [['W', 'chomper'], ['E', 'chomper'], ['NE', 'sprinter'], ['SW', 'chomper']] },
  { name: 'Berry Patch', note: 'Watch for sprinters on the flanks.', seconds: 26, gap: 2.35, cap: 6, pace: 1.06, theme: 'berry', traps: [[180, 235], [180, 440]], waves: [['W', 'sprinter'], ['SE', 'chomper'], ['NW', 'sprinter'], ['E', 'chomper']] },
  { name: 'Moon Picnic', note: 'Scouts try to cut off your turns.', seconds: 28, gap: 2.2, cap: 6, pace: 1.08, theme: 'dusk', traps: [[112, 333], [248, 333]], waves: [['NW', 'scout'], ['SE', 'chomper'], ['NE', 'scout'], ['SW', 'chomper'], ['E', 'sprinter']] },
  { name: 'Mint Switchback', note: 'Drag the pack across the diagonal.', seconds: 30, gap: 2.05, cap: 7, pace: 1.1, theme: 'mint', traps: [[91, 232], [180, 340], [267, 458]], waves: [['SW', 'sprinter'], ['NE', 'scout'], ['W', 'chomper'], ['SE', 'sprinter'], ['NW', 'chomper']] },
  { name: 'Jam Junction', note: 'Crossing waves leave small gaps.', seconds: 32, gap: 1.85, cap: 8, pace: 1.13, theme: 'berry', traps: [[95, 426], [265, 245]], waves: [['E', 'scout'], ['W', 'scout'], ['NW', 'sprinter'], ['SE', 'sprinter'], ['SW', 'chomper']] },
  { name: 'Golden Stampede', note: 'Chain traps before the pack closes.', seconds: 34, gap: 1.7, cap: 8, pace: 1.16, theme: 'honey', traps: [[180, 185], [180, 333], [180, 480]], waves: [['NW', 'sprinter'], ['NE', 'sprinter'], ['SW', 'scout'], ['SE', 'sprinter'], ['W', 'chomper'], ['E', 'scout']] },
  { name: 'Midnight Dash', note: 'Save a dash for the sharpest turn.', seconds: 36, gap: 1.55, cap: 9, pace: 1.19, theme: 'dusk', traps: [[90, 335], [270, 335]], waves: [['SW', 'sprinter'], ['NE', 'scout'], ['W', 'sprinter'], ['SE', 'scout'], ['NW', 'sprinter'], ['E', 'scout']] },
  { name: 'Thorn Circuit', note: 'Keep circling as the gates fill up.', seconds: 38, gap: 1.43, cap: 10, pace: 1.21, theme: 'mint', traps: [[91, 220], [267, 220], [180, 455]], waves: [['NE', 'scout'], ['SE', 'sprinter'], ['W', 'scout'], ['NW', 'chomper'], ['SW', 'sprinter'], ['E', 'sprinter']] },
  { name: 'Clover Crown', note: 'One last chase with the whole pack.', seconds: 42, gap: 1.26, cap: 11, pace: 1.24, theme: 'meadow', traps: [[88, 224], [272, 224], [88, 449], [272, 449]], waves: [['W', 'sprinter'], ['NE', 'scout'], ['SW', 'scout'], ['E', 'sprinter'], ['NW', 'sprinter'], ['SE', 'scout']] },
];

export const GATES = {
  NW: [80, 105], NE: [280, 105], W: [23, 333], E: [337, 333], SW: [80, 566], SE: [280, 566],
};

export const PICKUP_SPOTS = [[240, 293], [94, 177], [269, 487], [76, 374], [185, 162], [177, 508], [272, 169], [123, 477]];
export const PICKUP_ORDER = ['coin', 'shield', 'coin', 'frost', 'coin'];
