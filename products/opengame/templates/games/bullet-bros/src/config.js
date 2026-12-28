export const FIELD = {
  width: 960,
  height: 540,
  left: 46,
  right: 914,
  top: 70,
  bottom: 474,
};

export const RULES = {
  shotSpeed: 810,
  shotRadius: 4,
  maxBanks: 4,
  maxDistance: 3100,
  maxStep: 3,
  turnSpeed: 2.5,
  tapThreshold: 13,
  roundBonus: 50,
};

export const PALETTE = {
  rail: '#68e9ff',
  player: '#79f1ff',
  shot: '#c7faff',
  bank: '#ffe39a',
  target: '#ff7581',
  shield: '#ffcc76',
  mover: '#cf98ff',
};

const target = (x, y) => ({ x, y, kind: 'target' });
const shield = (x, y) => ({ x, y, kind: 'shield' });
const mover = (x, y, axis, range, rate = 1.65) => ({ x, y, kind: 'mover', axis, range, rate });
const wall = (x, y, w, h) => ({ x, y, w, h });

// Walls use top-left coordinates. Launchers and drones use center coordinates.
export const STAGES = [
  {
    name: 'First Contact', rounds: 5, player: [177, 343], angle: -.23,
    hint: 'Line up the shot and knock out both drones.',
    walls: [], targets: [target(637, 235), target(757, 343)],
  },
  {
    name: 'Bank Shot', rounds: 5, player: [175, 345], angle: -.63,
    hint: 'Gold shields open when a shot bounces.',
    walls: [], targets: [shield(662, 150), target(733, 344)],
  },
  {
    name: 'Blind Corner', rounds: 6, player: [172, 323], angle: -.71,
    hint: 'Use the top or bottom rail to shoot around cover.',
    walls: [wall(424, 187, 65, 178)], targets: [target(676, 211), shield(766, 332), target(604, 396)],
  },
  {
    name: 'Cross Traffic', rounds: 6, player: [161, 346], angle: -.39,
    hint: 'Lead the moving drones. Their trails show where they can travel.',
    walls: [wall(470, 253, 163, 32)], targets: [mover(680, 163, 'x', 100), mover(765, 370, 'y', 68), target(491, 397)],
  },
  {
    name: 'Double Take', rounds: 6, player: [151, 302], angle: -.5,
    hint: 'Shots pass through drones. Line up two for a combo.',
    walls: [wall(405, 300, 206, 28)], targets: [target(474, 209), target(725, 137), shield(700, 363), target(801, 406)],
  },
  {
    name: 'The Switchback', rounds: 7, player: [169, 370], angle: -.55,
    hint: 'Metal barriers reflect shots just like the outer rails.',
    walls: [wall(359, 156, 39, 187), wall(588, 278, 38, 154)],
    targets: [shield(545, 154), target(487, 351), mover(755, 205, 'y', 76), target(786, 390)],
  },
  {
    name: 'Moving Parts', rounds: 7, player: [153, 256], angle: .38,
    hint: 'Wait for a clear line as the drones pass the barriers.',
    walls: [wall(338, 264, 153, 30), wall(619, 199, 38, 131)],
    targets: [mover(462, 151, 'x', 73, 2), mover(563, 380, 'x', 77), mover(796, 263, 'y', 92, 1.9), shield(755, 408)],
  },
  {
    name: 'Pinball Alley', rounds: 8, player: [147, 385], angle: -.76,
    hint: 'Follow the gold path after the first bounce.',
    walls: [wall(304, 189, 34, 148), wall(473, 312, 202, 28), wall(738, 170, 37, 118)],
    targets: [shield(465, 150), shield(600, 237), target(828, 182), mover(787, 385, 'x', 65), target(400, 415)],
  },
  {
    name: 'Gold Rush', rounds: 8, player: [160, 267], angle: -.57,
    hint: 'Bank early to open shields on both sides of the room.',
    walls: [wall(381, 233, 65, 69), wall(567, 150, 36, 115), wall(677, 334, 145, 29)],
    targets: [shield(626, 115), shield(522, 374), shield(817, 226), mover(738, 166, 'x', 75), target(829, 421)],
  },
  {
    name: 'Final Circuit', rounds: 8, player: [151, 350], angle: -.57,
    hint: 'Use the rails, lead the movers, and make every round count.',
    walls: [wall(283, 167, 36, 125), wall(456, 282, 153, 33), wall(672, 163, 40, 150), wall(755, 363, 109, 31)],
    targets: [shield(430, 143), mover(532, 194, 'x', 76, 2), target(400, 407), shield(800, 140), mover(802, 266, 'y', 72, 1.85), shield(889, 433)],
  },
];
