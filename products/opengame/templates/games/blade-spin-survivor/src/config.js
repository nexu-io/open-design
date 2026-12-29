export const ARENA = { width: 390, height: 720, inset: 19 };
export const HERO = {
  hp: 5, speed: 195, spin: 4.6, orbit: 51, maxBlades: 8,
  gemStep: 6, charge: 6, burstRadius: 139, recovery: 0.85,
};
export const PALETTE = {
  gold: '#ffbf73', mint: '#7dffe4', ice: '#ccfaff', pink: '#ff678b',
  field: '#11192b', abyss: '#070d19',
};
export const WEAPONS = [
  { name: 'Razor', radius: 13, hit: 1, color: '#a7f5ff' },
  { name: 'Axe', radius: 16, hit: 2, color: '#ffbd73' },
  { name: 'Plasma saw', radius: 17, hit: 2, color: '#de9bff' },
];
export const ENEMIES = {
  mite: { radius: 13, hp: 1, speed: 64, score: 100, color: '#eb5b93' },
  skitter: { radius: 10, hp: 1, speed: 108, score: 160, color: '#f99565' },
  brute: { radius: 20, hp: 5, speed: 46, score: 400, color: '#b28aff' },
  sentinel: { radius: 26, hp: 14, speed: 62, score: 1000, color: '#ff6685' },
};
export const MODES = {
  standard: { label: 'Standard', speed: 1, cadence: 1, hp: 5, score: 1 },
  overdrive: { label: 'Overdrive', speed: 1.22, cadence: 0.77, hp: 4, score: 1.5 },
};

// Each wave sets its formation and cadence, followed by ordered packs [enemy, count].
export const STAGES = [
  { name: 'Dusk Gate', brief: 'Find your rhythm against the first swarm.', hue: '#50dbc4', waves: [
    ['north', 0.39, ['mite', 9]], ['flanks', 0.34, ['mite', 10], ['skitter', 4]], ['ring', 0.30, ['mite', 12], ['brute', 2]],
  ] },
  { name: 'Ember Docks', brief: 'Fast packs cross the arena from both sides.', hue: '#ff9972', waves: [
    ['flanks', 0.32, ['skitter', 10]], ['south', 0.28, ['mite', 10], ['skitter', 8]], ['corners', 0.27, ['skitter', 12], ['brute', 3]],
  ] },
  { name: 'Glass Market', brief: 'Bait the corner rushes, then cut across.', hue: '#89ceff', waves: [
    ['corners', 0.29, ['mite', 12], ['skitter', 5]], ['corners', 0.25, ['skitter', 14], ['brute', 3]], ['flanks', 0.24, ['mite', 10], ['sentinel', 1], ['skitter', 5]],
  ] },
  { name: 'Ash Viaduct', brief: 'Armored packs close in from opposite ends.', hue: '#ffca72', waves: [
    ['ends', 0.31, ['brute', 5], ['mite', 12]], ['ends', 0.25, ['skitter', 12], ['brute', 6]], ['ring', 0.24, ['brute', 7], ['mite', 13]],
  ] },
  { name: 'Violet Vault', brief: 'Use your burst to break the ring.', hue: '#ca9dff', waves: [
    ['ring', 0.26, ['mite', 15], ['skitter', 6]], ['ring', 0.22, ['brute', 7], ['skitter', 13]], ['corners', 0.23, ['sentinel', 1], ['mite', 18], ['brute', 5]],
  ] },
  { name: 'Signal Yard', brief: 'Chains of runners leave little room to turn.', hue: '#6df2aa', waves: [
    ['north', 0.18, ['skitter', 18]], ['flanks', 0.18, ['skitter', 25], ['brute', 4]], ['ends', 0.19, ['skitter', 18], ['sentinel', 2]],
  ] },
  { name: 'Crimson Relay', brief: 'Two sentinels anchor the opening rush.', hue: '#ff7182', waves: [
    ['ends', 0.22, ['sentinel', 2], ['mite', 14]], ['corners', 0.19, ['brute', 8], ['skitter', 16]], ['ring', 0.18, ['mite', 16], ['sentinel', 3], ['skitter', 10]],
  ] },
  { name: 'Neon Spire', brief: 'Thin the swarm before the armor arrives.', hue: '#67d9ff', waves: [
    ['flanks', 0.16, ['mite', 23], ['skitter', 10]], ['ends', 0.18, ['brute', 12], ['skitter', 14]], ['corners', 0.17, ['sentinel', 3], ['brute', 8], ['mite', 12]],
  ] },
  { name: 'Black Furnace', brief: 'Heavy packs tighten the perimeter.', hue: '#ff9e5d', waves: [
    ['ring', 0.19, ['brute', 11], ['skitter', 16]], ['flanks', 0.16, ['sentinel', 3], ['brute', 10], ['skitter', 10]], ['ring', 0.16, ['sentinel', 4], ['mite', 24], ['brute', 9]],
  ] },
  { name: 'Last Light', brief: 'Survive the siege from every edge.', hue: '#f4c9ff', waves: [
    ['corners', 0.15, ['skitter', 27], ['brute', 10]], ['ends', 0.15, ['sentinel', 4], ['brute', 13], ['skitter', 12]], ['ring', 0.13, ['sentinel', 5], ['skitter', 22], ['brute', 12], ['mite', 12]],
  ] },
];
