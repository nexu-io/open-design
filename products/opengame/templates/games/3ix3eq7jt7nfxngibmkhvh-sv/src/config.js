export const FIELD = { width: 360, height: 520, inset: 12, drain: 489 };

export const PHYSICS = {
  step: 1 / 120,
  radius: 11,
  gravity: 570,
  maxSpeed: 810,
  lineLife: 7,
  lineHits: 3,
  lineLength: 220,
  tapLength: 114,
  drops: 5,
};

export const PALETTE = {
  nearBlack: '#070d19',
  deepBlue: '#102139',
  rail: '#36edff',
  railCore: '#e8fdff',
  mint: '#aaffcb',
  gold: '#ffcd73',
  violet: '#a48bff',
  rose: '#fe799f',
};

export const UPGRADES = [
  { id: 'value', label: 'Payout', costs: [24, 52, 95], values: [8, 13, 20, 30] },
  { id: 'lines', label: 'Rail slots', costs: [20, 46, 82], values: [2, 3, 4, 5] },
  { id: 'bounce', label: 'Rebound', costs: [22, 50, 90], values: [335, 377, 423, 470] },
];

// Bumpers are [x, y, radius] in field coordinates.
export const LEVELS = [
  { name: 'First Deposit', goal: 96, time: 45, launch: 42, accent: '#51eaff', bumpers: [] },
  { name: 'Side Street', goal: 132, time: 47, launch: -66, accent: '#75f0de', bumpers: [[88, 240, 19]] },
  { name: 'Double Entry', goal: 171, time: 49, launch: 78, accent: '#aaffcb', bumpers: [[77, 300, 19], [282, 233, 19]] },
  { name: 'Cross Traffic', goal: 216, time: 51, launch: -91, accent: '#8ab7ff', bumpers: [[174, 180, 23], [92, 353, 18], [276, 317, 16]] },
  { name: 'Night Shift', goal: 267, time: 53, launch: 105, accent: '#b29cff', bumpers: [[85, 208, 19], [272, 211, 19], [180, 350, 24]] },
  { name: 'High Yield', goal: 324, time: 55, launch: -116, accent: '#ffc98b', bumpers: [[187, 149, 18], [88, 272, 22], [263, 327, 22], [148, 411, 15]] },
  { name: 'Switchback', goal: 387, time: 57, launch: 129, accent: '#ffa5d8', bumpers: [[102, 170, 17], [244, 216, 21], [111, 302, 20], [258, 384, 18]] },
  { name: 'Rush Hour', goal: 456, time: 59, launch: -142, accent: '#ff9c9e', bumpers: [[89, 192, 19], [260, 173, 19], [175, 283, 23], [83, 403, 16], [282, 385, 19]] },
  { name: 'The Wire', goal: 528, time: 62, launch: 155, accent: '#94b4ff', bumpers: [[131, 171, 18], [226, 224, 18], [123, 281, 18], [234, 339, 18], [138, 397, 18]] },
  { name: 'Vault Run', goal: 610, time: 65, launch: -168, accent: '#ffd284', bumpers: [[93, 160, 20], [267, 160, 20], [180, 228, 22], [88, 322, 19], [272, 322, 19], [180, 399, 18]] },
];
