export const VIEW = { width: 390, height: 693, x: 195, y: 342 };

export const RULES = {
  step: 1 / 120,
  launchTime: 2,
  spawnDistance: 66,
  radius: 19,
  acceleration: 420,
  speed: 255,
  drag: 1.95,
  rebound: 0.76,
  boost: 245,
  boostCooldown: 1.05,
  maxSpin: 100,
  comboTime: 1.3,
};

export const PLAYERS = [
  { name: 'Cyan', main: '#48e2ff', light: '#d8feff', shade: '#1261a5', dark: '#0e283d' },
  { name: 'Ember', main: '#ff9051', light: '#fff0c4', shade: '#a4364b', dark: '#461e2a' },
];

const makeLevel = (name, guide, radius, time, drain, accent, options = {}) => ({
  name, guide, radius, time, drain, accent,
  swirl: 0,
  shrink: 0,
  bumpers: [],
  charge: 0,
  impact: 1,
  ...options,
});

export const LEVELS = [
  makeLevel('Rooftop Ring', 'Open ring. Line up your first hit.', 147, 40, 1.15, '#8defff'),
  makeLevel('Crosswind', 'The floor pushes clockwise.', 145, 38, 1.3, '#83b4ff', { swirl: 95 }),
  makeLevel('Bounce Yard', 'Bank off the two steel bumpers.', 145, 36, 1.35, '#b4efff', { bumpers: [[-67, 0, 16], [67, 0, 16]] }),
  makeLevel('Power Grid', 'Collect the center charge to restore spin.', 142, 36, 1.72, '#a1ffe2', { charge: 5 }),
  makeLevel('Reverse Current', 'Steer against a fast countercurrent.', 141, 35, 1.45, '#aab4ff', { swirl: -150, bumpers: [[0, 0, 19]] }),
  makeLevel('Impact Bay', 'Hard collisions drain more spin.', 139, 34, 1.6, '#ffc191', { impact: 1.45, bumpers: [[-63, -37, 14], [63, 37, 14]] }),
  makeLevel('Closing Vice', 'The ring closes as the clock runs down.', 147, 34, 1.58, '#ff9ca6', { shrink: 47 }),
  makeLevel('Turbine Deck', 'Fast current, three bumpers, one charge.', 142, 33, 1.76, '#b1fee0', { swirl: 165, charge: 6, bumpers: [[0, 110, 13], [-72, -32, 13], [72, -32, 13]] }),
  makeLevel('Overdrive', 'A closing ring with a heavy countercurrent.', 144, 32, 1.86, '#e7afff', { swirl: -178, shrink: 38, impact: 1.25 }),
  makeLevel('Last Light', 'Keep moving as the final ring collapses.', 143, 30, 1.95, '#ffe2a2', { swirl: 175, shrink: 54, charge: 6, impact: 1.35, bumpers: [[-65, 0, 12], [65, 0, 12]] }),
];
