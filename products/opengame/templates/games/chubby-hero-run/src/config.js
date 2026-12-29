export const RULES = {
  hearts: 3,
  runSpeed: 5.8,
  steerSpeed: 7.7,
  steerLimit: 5.1,
  gravity: 18,
  jumpSpeed: 8.8,
  springSpeed: 10.8,
  edgeBuffer: 0.42,
  maxStep: 1 / 60,
  coinScore: 100,
  stompScore: 250,
  clearScore: 500,
  comboWindow: 2.1,
};

export const PALETTES = [
  { turf: 0x66c573, rim: 0x286c52, rock: 0x394a5c, leaf: 0x288b64, glow: 0xbdf789, slime: 0xb6da45 },
  { turf: 0x72cfc0, rim: 0x327d85, rock: 0x394968, leaf: 0x38a299, glow: 0x9effe8, slime: 0xea8588 },
  { turf: 0xe4af60, rim: 0x8e4f3b, rock: 0x51415c, leaf: 0xdb7f58, glow: 0xffd089, slime: 0x91e080 },
  { turf: 0xa49dec, rim: 0x605895, rock: 0x3b355b, leaf: 0x6a64b3, glow: 0xe4beff, slime: 0xffb286 },
];

// Interior islands are authored as [x, gap, width, depth, height, feature].
// Optional features are sway, spring, guard, patrol (sway + guard), and lift (sway + spring).
const stage = (name, palette, route) => ({ name, palette: PALETTES[palette], route });

export const STAGES = [
  stage('Mosslight Meadow', 0, [
    [0, 2.7, 4.5, 3.4, 0], [0.8, 3.1, 4.1, 3.5, 0.12], [-0.85, 3.3, 4.2, 3.7, 0.05, 'sway'],
    [0, 3.1, 4.1, 3.4, 0.05, 'spring'], [1.15, 4.5, 4.2, 3.8, 0.35, 'guard'],
  ]),
  stage('Fernstep Crossing', 0, [
    [-1, 3, 4, 3.4, 0], [0.65, 3.3, 3.7, 3.4, 0.16, 'sway'], [1.4, 3.45, 3.6, 3.2, 0.25, 'guard'],
    [-0.55, 3.2, 3.9, 3.5, 0.05], [-1.4, 3.3, 3.6, 3.3, 0.2, 'spring'], [1.1, 4.65, 3.8, 3.7, 0.45, 'guard'],
  ]),
  stage('Ripplecap Ford', 1, [
    [1.3, 3.15, 3.95, 3.4, 0, 'sway'], [-0.6, 3.3, 3.6, 3.4, 0.2, 'guard'], [-1.35, 3.45, 3.5, 3.1, 0.42],
    [0.9, 3.45, 3.55, 3.65, 0.21, 'lift'], [1.55, 4.65, 3.8, 3.4, 0.65, 'guard'], [0, 3.6, 3.65, 3.4, 0.42, 'sway'],
  ]),
  stage('Lanternroot Hollows', 1, [
    [-1.35, 3.25, 3.55, 3.45, 0.16, 'guard'], [0.7, 3.45, 3.5, 3.25, 0.36, 'sway'], [1.6, 3.5, 3.2, 3.35, 0.52],
    [-0.65, 3.6, 3.45, 3.3, 0.54, 'spring'], [-1.4, 4.75, 3.75, 3.7, 0.91, 'patrol'], [1.1, 3.55, 3.6, 3.6, 0.64],
    [0, 3.5, 3.6, 3.45, 0.75, 'guard'],
  ]),
  stage('Honeyglass Bluffs', 2, [
    [1.5, 3.25, 3.6, 3.4, 0.18], [-0.85, 3.6, 3.45, 3.3, 0.38, 'lift'], [-1.55, 4.6, 3.45, 3.5, 0.78, 'guard'],
    [0.95, 3.6, 3.4, 3.2, 0.53, 'patrol'], [1.65, 3.65, 3.4, 3.3, 0.58, 'spring'], [-0.95, 4.9, 3.65, 3.6, 1, 'guard'],
    [0, 3.55, 3.6, 3.3, 0.91],
  ]),
  stage('Cinderbell Gardens', 2, [
    [-1.4, 3.4, 3.5, 3.35, 0.2, 'patrol'], [0.9, 3.65, 3.15, 3.2, 0.42], [1.8, 3.75, 3.12, 3.35, 0.47, 'spring'],
    [-1.1, 4.95, 3.45, 3.4, 0.9, 'patrol'], [-1.7, 3.65, 3.2, 3.4, 0.72], [0.6, 3.7, 3.45, 3.5, 0.78, 'lift'],
    [1.7, 4.85, 3.55, 3.55, 1.17, 'guard'], [0, 3.6, 3.85, 3.5, 1.08, 'guard'],
  ]),
  stage('Moonspore Steps', 3, [
    [1.65, 3.4, 3.4, 3.35, 0.2, 'sway'], [-0.85, 3.65, 3.25, 3.3, 0.39, 'guard'], [-1.5, 3.7, 3.25, 3.5, 0.52, 'lift'],
    [1.35, 4.95, 3.4, 3.4, 0.95, 'guard'], [1.8, 3.75, 3.18, 3.3, 0.87, 'patrol'], [-0.85, 3.75, 3.25, 3.35, 0.85, 'spring'],
    [-1.7, 5, 3.45, 3.5, 1.23, 'guard'], [0.9, 3.75, 3.5, 3.5, 1.13, 'sway'],
  ]),
  stage('The Briar Crown', 3, [
    [-1.65, 3.45, 3.4, 3.4, 0.15, 'patrol'], [1.1, 3.7, 3.2, 3.25, 0.34, 'lift'], [1.8, 4.95, 3.25, 3.4, 0.8, 'guard'],
    [-0.75, 3.75, 3.3, 3.5, 0.84, 'patrol'], [-1.8, 3.8, 3.2, 3.3, 0.96, 'spring'], [1.15, 5.05, 3.4, 3.4, 1.42, 'patrol'],
    [1.95, 3.8, 3.15, 3.25, 1.25], [-0.75, 3.8, 3.25, 3.3, 1.37, 'spring'], [0.8, 5.1, 3.65, 3.6, 1.78, 'guard'],
  ]),
];
