export const FIELD = { width: 960, height: 540, left: 32, right: 928, top: 99, bottom: 501 };

export const RULES = {
  speed: 248,
  swarmRadius: 13,
  pickupRadius: 22,
  gateRadius: 32,
  health: 3,
  invulnerability: 1.25,
  comboWindow: 2.35,
  points: 100,
  maxCombo: 8,
  maxStep: 1 / 30,
};

export const PALETTES = {
  glass: { light: '#e4fff4', mid: '#69f3cf', dark: '#08787b', glow: '#2efcc0' },
  tide: { light: '#e5faff', mid: '#75dfff', dark: '#185db5', glow: '#47c7ff' },
  dusk: { light: '#fff2ff', mid: '#d9a1ff', dark: '#7438ad', glow: '#c789ff' },
  sun: { light: '#fff8d5', mid: '#ffd57c', dark: '#a8621b', glow: '#ffbb56' },
  hazard: { light: '#fff0c8', mid: '#ff856b', dark: '#7b213d', glow: '#ff635e' },
};

const point = ([column, row]) => ({ x: 61 + column * 76, z: 115 + row * 61 });
const stage = (name, theme, seconds, quota, start, gate, drops, patrols = []) => ({
  name, theme, seconds, quota, start: point(start), gate: point(gate),
  drops: drops.map(point),
  patrols: patrols.map(([column, row, swingX, swingZ, rate, phase = 0, radius = 16]) => ({
    ...point([column, row]), swingX, swingZ, rate, phase, radius,
  })),
});

// Patrol offsets are pixels, rate is radians per second, and phase is radians.
export const LEVELS = [
  stage('Stillwater', 'glass', 36, 5, [0, 3], [11, 3],
    [[2, 3], [3, 2], [5, 2], [6, 4], [8, 4], [9, 3]]),
  stage('Copper Drift', 'sun', 35, 6, [0, 5], [11, 1],
    [[2, 5], [3, 3], [4, 1], [6, 1], [7, 4], [9, 4], [10, 2]],
    [[5, 3, 0, 96, 1.6]]),
  stage('Blue Channel', 'tide', 34, 6, [0, 1], [11, 5],
    [[1, 2], [3, 4], [4, 5], [5, 1], [7, 2], [8, 5], [10, 4]],
    [[3, 2, 83, 0, 1.35], [8, 3, 0, 120, 1.6, 2]]),
  stage('Night Bloom', 'dusk', 33, 7, [5, 6], [5, 0],
    [[2, 5], [1, 3], [2, 1], [4, 2], [7, 2], [9, 1], [10, 3], [8, 5]],
    [[4, 3, 0, 104, 1.65], [7, 3, 0, 104, 1.65, 3.14]]),
  stage('Glass Shoals', 'glass', 32, 7, [0, 3], [11, 3],
    [[1, 1], [2, 5], [4, 4], [4, 1], [6, 2], [7, 5], [9, 4], [10, 1]],
    [[3, 3, 43, 109, 1.65], [6, 4, 97, 0, 1.8, 2], [9, 2, 0, 91, 2.2]]),
  stage('Ember Wake', 'sun', 30, 8, [11, 5], [0, 1],
    [[10, 3], [9, 1], [8, 5], [7, 3], [6, 1], [4, 1], [4, 5], [2, 4], [1, 2]],
    [[8, 3, 116, 0, 1.9], [5, 3, 0, 139, 2, 1.5], [2, 3, 0, 102, 2.2]]),
  stage('Undertow', 'tide', 29, 8, [0, 5], [11, 0],
    [[1, 4], [2, 1], [3, 5], [4, 2], [5, 4], [7, 5], [7, 1], [9, 3], [10, 1]],
    [[3, 3, 124, 0, 2], [6, 2, 0, 110, 2.3, 1], [8, 4, 40, 83, 2.1], [10, 3, 0, 118, 2.2, 2]]),
  stage('Violet Pulse', 'dusk', 28, 9, [5, 3], [11, 5],
    [[1, 1], [1, 5], [3, 2], [3, 5], [5, 0], [6, 5], [7, 2], [8, 5], [9, 1], [10, 3]],
    [[2, 3, 55, 123, 2.1], [5, 2, 105, 0, 2.3, 2], [8, 3, 0, 137, 2.4], [10, 2, 49, 65, 2.2, 1]]),
  stage('Solar Current', 'sun', 27, 9, [11, 1], [0, 5],
    [[10, 4], [9, 1], [8, 5], [7, 2], [6, 5], [4, 1], [4, 5], [3, 3], [2, 1], [1, 4]],
    [[2, 3, 0, 133, 2.45], [4, 3, 91, 0, 2.35, 2], [6, 3, 0, 146, 2.55, 1], [8, 3, 0, 133, 2.45, 3], [9, 3, 92, 0, 2.3]]),
  stage('The Confluence', 'glass', 26, 10, [0, 3], [11, 3],
    [[1, 0], [1, 6], [2, 3], [3, 1], [4, 5], [5, 0], [6, 6], [7, 2], [8, 4], [9, 1], [10, 5]],
    [[2, 3, 56, 144, 2.7], [4, 2, 110, 65, 2.4], [5, 4, 0, 92, 2.7, 1], [7, 3, 85, 107, 2.5, 3], [9, 3, 47, 150, 2.75, 1]]),
];
