export const FIELD = { width: 432, height: 768 };

export const FLIGHT = {
  hull: 4,
  maxPower: 4,
  shipRadius: 13,
  steering: 15,
  keyboardSpeed: 350,
  immunity: 1.35,
  comboWindow: 3.2,
  maxStep: 1 / 30,
};

export const MODES = {
  patrol: { enemyFire: 1, shotSpeed: 1, armor: 1, score: 1 },
  veteran: { enemyFire: 0.73, shotSpeed: 1.22, armor: 1.2, score: 1.5 },
};

export const HOSTILES = {
  scout:   { hp: 3, radius: 17, speed: 110, cadence: 2.5, points: 110, color: '#ff82a5' },
  striker: { hp: 5, radius: 19, speed: 95, cadence: 1.9, points: 190, color: '#ffac68' },
  warden:  { hp: 10, radius: 26, speed: 66, cadence: 2.2, points: 320, color: '#be9bff' },
};

export const COLORS = {
  ice: '#88eeff',
  plasma: '#67f3ff',
  hostile: '#ff669c',
  alloy: '#edfaff',
  brass: '#ffbd6d',
};

// Each wave lists its ship type, formation, count, and whether its leader drops a plasma core.
const wave = (type, formation, count, supply = false) => ({ type, formation, count, supply });

export const SECTORS = [
  { name: 'Lantern Reach', boss: 'Signal Eater', hue: '#6af1ff', attacks: ['fan'],
    waves: [wave('scout', 'wedge', 5, true), wave('scout', 'cross', 6), wave('striker', 'gate', 4, true)] },
  { name: 'Glass Belt', boss: 'Prism Warden', hue: '#99a5ff', attacks: ['fan', 'aim'],
    waves: [wave('scout', 'gate', 6, true), wave('striker', 'sweep', 5), wave('striker', 'wedge', 6, true)] },
  { name: 'Ember Drift', boss: 'Cinder Crown', hue: '#ffac78', attacks: ['aim', 'curtain'],
    waves: [wave('striker', 'cross', 6, true), wave('scout', 'sweep', 8), wave('warden', 'gate', 4, true)] },
  { name: 'Vesper Cloud', boss: 'Vesper Choir', hue: '#da9bff', attacks: ['cross', 'fan'],
    waves: [wave('scout', 'sweep', 8, true), wave('warden', 'wedge', 5), wave('striker', 'cross', 8, true)] },
  { name: 'Pale Meridian', boss: 'White Lancer', hue: '#b6e8ff', attacks: ['aim', 'cross'],
    waves: [wave('striker', 'gate', 8, true), wave('warden', 'cross', 6), wave('scout', 'wedge', 10, true)] },
  { name: 'Rift Anchorage', boss: 'Rift Harrow', hue: '#64f0ca', attacks: ['curtain', 'fan', 'aim'],
    waves: [wave('warden', 'gate', 6, true), wave('striker', 'wedge', 9), wave('warden', 'sweep', 6, true)] },
  { name: 'Obsidian Wake', boss: 'Night Anvil', hue: '#b290ff', attacks: ['cross', 'curtain', 'aim'],
    waves: [wave('striker', 'sweep', 10, true), wave('warden', 'wedge', 7), wave('striker', 'cross', 10, true)] },
  { name: 'Helix Grave', boss: 'Helix Regent', hue: '#ff8db3', attacks: ['spiral', 'aim', 'cross'],
    waves: [wave('warden', 'cross', 8, true), wave('striker', 'gate', 10), wave('warden', 'sweep', 8, true)] },
  { name: 'Crown of Dust', boss: 'Dust Sovereign', hue: '#ffce82', attacks: ['curtain', 'spiral', 'fan'],
    waves: [wave('warden', 'wedge', 9, true), wave('striker', 'cross', 12), wave('warden', 'gate', 8, true)] },
  { name: 'Last Horizon', boss: 'Horizon Breaker', hue: '#f490a6', attacks: ['spiral', 'cross', 'curtain', 'aim'],
    waves: [wave('warden', 'sweep', 9, true), wave('striker', 'wedge', 12), wave('warden', 'cross', 10, true)] },
];

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
