export const FIELD = Object.freeze({ width: 360, height: 640, top: 139, bottom: 537 });
export const RULES = Object.freeze({
  step: 1 / 120,
  gravity: 325,
  walkSpeed: 58,
  inkRadius: 4,
  heroRadius: 13,
  minimumStroke: 15,
  fallLimit: 540,
  bridgeLimit: 5.7,
});

export const PALETTE = Object.freeze({
  night: '#10222c',
  canopy: '#396a65',
  mint: '#9df7d5',
  ink: '#5de4c2',
  gold: '#ffd18a',
  amber: '#ec985c',
  paper: '#fff0ce',
});

const full = [[15, 345, 451]];
const falling = (at, x, drift = 0) => ({ kind: 'pod', at, x, y: 180, vx: drift, vy: 24 });
const rolling = (at, side, y = 431) => ({
  kind: 'rock', at, x: side === 'left' ? 20 : 340, y,
  vx: side === 'left' ? 142 : -142, vy: 0,
});
const dart = (at, side, y) => ({
  kind: 'dart', at, x: side === 'left' ? 18 : 342, y,
  vx: side === 'left' ? 205 : -205, vy: 0,
});

export const STAGES = [
  {
    name: 'Seed Shower', mode: 'shield', x: 180, ink: 215, duration: 3.8, ground: full,
    tip: 'Draw a roof over Mira, then let go.',
    hazards: [falling(.25, 174, 4), falling(.6, 197, -9), falling(1.05, 152, 12)],
    hint: [[116, 365], [176, 337], [244, 368]],
  },
  {
    name: 'Boulder Bend', mode: 'shield', x: 203, ink: 160, duration: 4.15, ground: full,
    tip: 'Raise a wall between Mira and the rolling stones.',
    hazards: [rolling(.25, 'left'), rolling(.85, 'left'), rolling(1.45, 'left')],
    hint: [[143, 448], [143, 347]],
  },
  {
    name: 'Twin Thorns', mode: 'shield', x: 179, ink: 255, duration: 4.35, ground: full,
    tip: 'Cover both sides with a single arch.',
    hazards: [dart(.25, 'left', 423), dart(.65, 'right', 403), falling(1.2, 179), dart(1.65, 'left', 403), dart(2, 'right', 423)],
    hint: [[132, 448], [132, 383], [177, 353], [227, 379], [227, 448]],
  },
  {
    name: 'The First Span', mode: 'bridge', x: 68, goal: 298, ink: 196,
    ground: [[17, 112, 448], [248, 343, 448]],
    tip: 'Connect the two gold anchors to bridge the ravine.',
    hazards: [],
    hint: [[91, 448], [269, 448]],
  },
  {
    name: 'High Lantern', mode: 'bridge', x: 61, goal: 298, ink: 208,
    ground: [[18, 105, 468], [239, 343, 417]],
    tip: 'Draw a gentle ramp to the higher ledge.',
    hazards: [dart(2.45, 'right', 481)],
    hint: [[86, 468], [110, 467], [236, 417], [257, 417]],
  },
  {
    name: 'Split Crossing', mode: 'bridge', x: 55, goal: 302, ink: 246,
    ground: [[16, 92, 440], [166, 201, 460], [267, 346, 433]],
    tip: 'Use the middle ledge to join both gaps in one stroke.',
    hazards: [dart(.75, 'right', 468), dart(2.7, 'left', 469)],
    hint: [[82, 440], [159, 457], [186, 459], [262, 433], [286, 433]],
  },
  {
    name: 'Crossfire', mode: 'shield', x: 171, ink: 250, duration: 4.9, ground: full,
    tip: 'Link two low walls with a roof to stop all three threats.',
    hazards: [rolling(.2, 'right'), dart(.65, 'left', 410), falling(1, 161, 8), falling(1.45, 197, -15), rolling(2.6, 'left'), dart(2.8, 'right', 393)],
    hint: [[123, 447], [123, 383], [171, 360], [219, 383], [219, 448]],
  },
  {
    name: 'Under the Briars', mode: 'bridge', x: 63, goal: 299, ink: 209,
    ground: [[17, 105, 422], [238, 344, 465]],
    tip: 'Dip below the thorns. Keep your path up to the lantern.',
    hazards: [dart(.85, 'left', 389), dart(1.8, 'right', 408), dart(2.6, 'left', 402)],
    hint: [[86, 422], [110, 422], [153, 454], [201, 480], [249, 465]],
  },
  {
    name: 'Rookery', mode: 'shield', x: 235, ink: 222, duration: 5.2, ground: full,
    tip: 'Keep the right wall low and the roof close to Mira to save ink.',
    hazards: [dart(.2, 'right', 401), rolling(.4, 'right'), falling(.85, 236), falling(1.3, 255, -9), dart(1.8, 'left', 405), falling(2.1, 216, 7), rolling(2.65, 'left'), dart(3.2, 'right', 428)],
    hint: [[192, 447], [192, 390], [232, 371], [276, 388], [276, 447]],
  },
  {
    name: 'Lantern Run', mode: 'bridge', x: 53, goal: 304, ink: 270,
    ground: [[15, 88, 443], [153, 185, 412], [260, 345, 458]],
    tip: 'Climb over the lower volley, then slope down into the grove.',
    hazards: [dart(.75, 'right', 452), dart(1.65, 'left', 446), dart(2.25, 'right', 362), dart(2.9, 'left', 375)],
    hint: [[72, 443], [146, 412], [184, 412], [225, 430], [267, 458], [285, 458]],
  },
];
