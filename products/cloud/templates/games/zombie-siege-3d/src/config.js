export const ARENA = {
  edge: 9.15,
  spawn: 11.5,
  wallRadius: 3.75,
  coreRadius: 1.65,
  coreHealth: 100,
  playerSpeed: 6.8,
  pickupRadius: 2.3,
  openingTime: 3.8,
  breakTime: 4.6,
  initialCharge: 45,
  pulseRadius: 5.2,
};

export const COLORS = {
  sky: 0x192c3a,
  foundation: 0x172933,
  concrete: 0x40525a,
  steel: 0x253640,
  trim: 0x778a8d,
  amber: 0xffc363,
  mint: 0x75f6c1,
  cyan: 0x56e7ff,
  violet: 0xcb9aff,
  enemy: 0xfc7365,
};

export const ZONES = [
  { id: 'tower', name: 'Sentinel', x: -3.6, z: 2.7, cost: [25, 45, 65], color: 'cyan' },
  { id: 'trap', name: 'Shock traps', x: 3.6, z: 2.7, cost: [20, 35, 55], color: 'violet' },
  { id: 'wall', name: 'Barricades', x: 3.6, z: -2.7, cost: [18, 35, 55], color: 'mint' },
  { id: 'weapon', name: 'Armory', x: -3.6, z: -2.7, cost: [25, 45, 70], color: 'amber' },
];

export const ENEMIES = {
  walker: { health: 27, speed: 1.46, damage: 7, scrap: 6, score: 100, scale: 1 },
  runner: { health: 17, speed: 2.66, damage: 5, scrap: 5, score: 140, scale: 0.82 },
  brute: { health: 108, speed: 0.96, damage: 15, scrap: 14, score: 320, scale: 1.5 },
};

// Each group has a type, count, and clockwise entry lanes starting at north.
export const LEVELS = [
  { name: 'Last Light', note: 'The north road is breached.', scrap: 30, interval: 0.7, tint: 0xffc083, waves: [
    [['walker', 8, '071']], [['walker', 9, '204'], ['runner', 3, '62']], [['walker', 12, '7135'], ['brute', 1, '0']],
  ] },
  { name: 'Broken Road', note: 'Fast packs cross the east flank.', scrap: 32, interval: 0.63, tint: 0xf2ae78, waves: [
    [['walker', 9, '12'], ['runner', 4, '2']], [['walker', 9, '135'], ['runner', 7, '24']], [['walker', 12, '026'], ['brute', 2, '24'], ['runner', 5, '13']],
  ] },
  { name: 'Slag Crossing', note: 'The west gate takes the first hit.', scrap: 33, interval: 0.61, tint: 0xf99176, waves: [
    [['walker', 11, '567'], ['brute', 1, '6']], [['runner', 10, '62'], ['walker', 8, '57']], [['brute', 3, '462'], ['walker', 13, '571'], ['runner', 5, '6']],
  ] },
  { name: 'Blackout', note: 'Runners approach from all sides.', scrap: 36, interval: 0.57, tint: 0x83baff, waves: [
    [['runner', 12, '0246']], [['walker', 15, '1357'], ['brute', 2, '04']], [['runner', 16, '01234567'], ['walker', 10, '0246'], ['brute', 2, '15']],
  ] },
  { name: 'Iron Teeth', note: 'Heavy mutants lead the assault.', scrap: 40, interval: 0.56, tint: 0xf89a60, waves: [
    [['brute', 3, '024'], ['walker', 8, '146']], [['brute', 4, '3571'], ['runner', 12, '2460']], [['walker', 15, '3062'], ['brute', 5, '0246'], ['runner', 7, '7531']],
  ] },
  { name: 'Ash Mile', note: 'Four waves with alternating flanks.', scrap: 42, interval: 0.54, tint: 0xf0b48b, waves: [
    [['walker', 13, '012'], ['runner', 5, '2']], [['brute', 3, '456'], ['runner', 12, '46']], [['runner', 16, '17'], ['walker', 8, '0']], [['brute', 4, '0624'], ['walker', 12, '1357'], ['runner', 8, '0246']],
  ] },
  { name: 'Dead Frequency', note: 'Pincer waves split the defense.', scrap: 48, interval: 0.51, tint: 0xbea1ff, waves: [
    [['walker', 16, '26'], ['runner', 8, '37']], [['brute', 4, '04'], ['walker', 10, '26']], [['runner', 18, '37'], ['brute', 3, '15']], [['brute', 5, '2604'], ['walker', 16, '3715'], ['runner', 10, '0624']],
  ] },
  { name: 'Red Sector', note: 'Short gaps between dense rushes.', scrap: 50, interval: 0.48, tint: 0xff8668, waves: [
    [['runner', 14, '123'], ['walker', 12, '456']], [['brute', 5, '12345'], ['runner', 10, '70']], [['walker', 18, '01234567'], ['brute', 4, '2460']], [['brute', 6, '6420'], ['runner', 16, '7513'], ['walker', 14, '0264']],
  ] },
  { name: 'Perimeter Zero', note: 'Every road feeds the swarm.', scrap: 54, interval: 0.46, tint: 0x88e9cf, waves: [
    [['runner', 18, '01234567'], ['brute', 2, '26']], [['walker', 18, '76543210'], ['brute', 5, '0156']], [['brute', 6, '723614'], ['runner', 14, '041526']], [['walker', 18, '02461357'], ['runner', 18, '13570246'], ['brute', 6, '642075']],
  ] },
  { name: 'Final Signal', note: 'Keep the relay alive until dawn.', scrap: 60, interval: 0.43, tint: 0xffaa78, waves: [
    [['walker', 18, '72165034'], ['runner', 10, '4062']], [['brute', 6, '637214'], ['runner', 14, '0246']], [['runner', 22, '01234567'], ['brute', 5, '7135']], [['brute', 7, '0135746'], ['runner', 20, '75316420'], ['walker', 20, '02461357']],
  ] },
];

export const TAU = Math.PI * 2;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
