export const WORLD = { width: 390, height: 720 };
export const RULES = {
  maxTier: 5, tierPower: 2.24, summonStep: 3, core: 7, firstWaveDelay: 5,
  waveBreak: 5, income: 2, comboTime: 2.8,
};

export const ELEMENTS = {
  laser: { name: 'Laser', ink: '#9a56f3', light: '#f8ddff', dark: '#492888', damage: 13, interval: .47, range: 107, cost: 32 },
  frost: { name: 'Frost', ink: '#44d6ed', light: '#daffff', dark: '#167798', damage: 13, interval: .66, range: 116, cost: 30 },
  cannon: { name: 'Cannon', ink: '#ffad47', light: '#fff1a5', dark: '#a84d2a', damage: 26, interval: .91, range: 108, cost: 36 },
};

export const ENEMIES = {
  scout: { hp: 44, speed: 58, reward: 8, size: 10, shell: '#a45b78', eye: '#ffd291' },
  runner: { hp: 37, speed: 86, reward: 8, size: 9, shell: '#b17b47', eye: '#fff4a0' },
  armor: { hp: 125, speed: 42, reward: 13, size: 13, shell: '#7275a6', eye: '#b3edff' },
  boss: { hp: 480, speed: 35, reward: 45, size: 19, shell: '#b64f70', eye: '#ffe491' },
};

export const MODES = {
  campaign: { label: 'Campaign', hp: 1, speed: 1, gold: 0 },
  veteran: { label: 'Veteran', hp: 1.31, speed: 1.13, gold: 9 },
};

// Each packet is [enemy type, count, interval in seconds].
const s = (n, gap = .72) => ['scout', n, gap];
const r = (n, gap = .54) => ['runner', n, gap];
const a = (n, gap = .85) => ['armor', n, gap];
const b = (n = 1) => ['boss', n, 1.4];

const routes = [
  [[46, 151], [46, 220], [333, 220], [333, 336], [57, 336], [57, 451], [333, 451], [333, 550], [195, 550], [195, 584]],
  [[344, 151], [344, 220], [57, 220], [57, 336], [333, 336], [333, 451], [57, 451], [57, 550], [195, 550], [195, 584]],
  [[195, 151], [195, 201], [328, 201], [328, 315], [63, 315], [63, 434], [328, 434], [328, 550], [195, 550], [195, 584]],
  [[49, 151], [49, 206], [342, 206], [342, 312], [77, 312], [77, 412], [311, 412], [311, 530], [113, 530], [113, 584]],
];

const slots = [
  [[105, 270], [195, 270], [284, 270], [105, 387], [195, 387], [284, 387], [105, 498], [195, 498], [284, 498]],
  [[284, 270], [195, 270], [105, 270], [284, 387], [195, 387], [105, 387], [284, 498], [195, 498], [105, 498]],
  [[268, 254], [179, 254], [91, 254], [111, 370], [200, 370], [286, 370], [110, 488], [195, 488], [281, 488]],
  [[105, 255], [195, 255], [284, 255], [123, 358], [210, 358], [297, 358], [108, 466], [192, 466], [267, 466]],
];

const biomes = {
  meadow: { top: '#b9ec85', grass: '#69ac65', edge: '#416952', path: '#e6be83', glow: '#f9df9a', flora: '#fdf0b5' },
  bloom: { top: '#e3c6ed', grass: '#a185b6', edge: '#685c8b', path: '#ecc4a9', glow: '#ffe3ba', flora: '#fff0da' },
  frost: { top: '#d4f8f9', grass: '#7dbfc4', edge: '#4d7f9e', path: '#bcd7e0', glow: '#edffff', flora: '#eaffff' },
  ember: { top: '#efd799', grass: '#bf9464', edge: '#8c5849', path: '#edbc86', glow: '#ffdda0', flora: '#ffe0a6' },
};

const stage = (name, terrain, route, hp, gold, waves) => ({
  name, palette: biomes[terrain], route: routes[route], pads: slots[route], hp, gold, waves,
});

export const STAGES = [
  stage('Verdant Outpost', 'meadow', 0, 1, 132, [[s(9)], [s(7), r(7)], [a(5), r(7), b()]]),
  stage('Blossom Switchback', 'bloom', 1, 1.09, 126, [[s(7), r(4)], [r(13, .45)], [a(8), s(5)], [r(8), a(4), b()]]),
  stage('Glacier Pass', 'frost', 2, 1.18, 134, [[a(5), s(5)], [s(9), a(6)], [r(14), a(5)], [a(8), b()]]),
  stage('Ember Run', 'ember', 3, 1.26, 140, [[r(14)], [a(8), r(8)], [r(18, .36)], [r(12), b(), r(8)]]),
  stage('Wildroot Bastion', 'meadow', 1, 1.37, 137, [[s(11), a(3)], [a(8), r(6)], [a(6), b()], [r(16), a(7)], [a(8), b()]]),
  stage('Petal Rampart', 'bloom', 2, 1.44, 141, [[r(9), s(9)], [r(16), a(4)], [a(14, .66)], [b(), r(13)], [a(9), b(), r(7)]]),
  stage('Whiteglass Ridge', 'frost', 3, 1.53, 146, [[a(7), s(9)], [a(12), r(6)], [r(18, .39), a(7)], [b(), a(10)], [r(11), a(8), b()]]),
  stage('Cinder Crossing', 'ember', 0, 1.67, 148, [[r(15), a(4)], [r(19, .33), s(8)], [a(12), b()], [r(20, .29), a(8)], [b(2), r(14)]]),
  stage('Crown of Clouds', 'bloom', 3, 1.78, 153, [[s(11), a(7)], [a(12), r(10)], [r(15), b()], [a(14), r(12)], [r(16, .31), b()], [a(9), b(2)]]),
  stage('The Last Citadel', 'ember', 2, 1.92, 160, [[r(12), a(7)], [a(14), s(9)], [b(), r(17)], [r(21, .34), a(11)], [a(12), b(2)], [r(15), a(11), b(2)]]),
];
