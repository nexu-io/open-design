export const WORLD = { width: 400, height: 760, landingY: 617 };

export const PHYSICS = {
  step: 1 / 120,
  frameLimit: 1 / 30,
  gravity: 900,
  damping: 0.994,
  iterations: 9,
  grabRadius: 42,
  comboBonusCap: 8,
};

export const PALETTE = {
  sky: ['#1b3456', '#101d34', '#080d19'],
  rope: ['#382334', '#9d6748', '#e5b881', '#ffdda6'],
  gold: ['#7e462d', '#f5a249', '#fff0ad'],
  mint: '#a3f5dd',
  coral: '#ff907a',
  ink: '#f6ead6',
};

// Anchor slots refer to columns from left to right. Drift is horizontal acceleration.
export const LEVELS = [
  { name: 'First Drop', brief: 'Cut the two glowing hangers to land safely.', cols: 7, rows: 5, span: 254, pins: [1, 5], bay: [200, 146], drift: 0 },
  { name: 'Side Pocket', brief: 'Swing right before you cut loose.', cols: 7, rows: 5, span: 252, pins: [0, 6], bay: [281, 104], drift: 0 },
  { name: 'Crosswind', brief: 'The drift will carry your rider left.', cols: 7, rows: 5, span: 256, pins: [0, 3, 6], bay: [118, 106], drift: -82 },
  { name: 'High Wire', brief: 'A short net gives you a longer drop.', cols: 8, rows: 4, span: 272, pins: [0, 4, 7], bay: [253, 94], drift: 60, lift: 26 },
  { name: 'Off Balance', brief: 'Watch how the uneven hangers swing.', cols: 8, rows: 5, span: 266, pins: [1, 2, 7], bay: [131, 92], drift: -38, slope: 23 },
  { name: 'Long Fall', brief: 'A narrow bay rewards a steady release.', cols: 8, rows: 5, span: 226, pins: [0, 2, 5, 7], bay: [213, 80], drift: 22, lift: 32 },
  { name: 'Far Shore', brief: 'Ride the wind to the far-right bay.', cols: 8, rows: 6, span: 266, pins: [0, 3, 5, 7], bay: [303, 86], drift: 112, slope: -16 },
  { name: 'Thread the Gap', brief: 'Guide the rider into the tight bay on the left.', cols: 9, rows: 5, span: 276, pins: [0, 2, 6, 8], bay: [106, 74], drift: -104, lift: 14 },
  { name: 'Split Span', brief: 'Release all five hangers in one sweep or cut a path through the mesh.', cols: 9, rows: 6, span: 276, pins: [0, 2, 4, 6, 8], bay: [263, 72], drift: 82, slope: 18 },
  { name: 'Night Landing', brief: 'Make one last precise landing through the crosswind.', cols: 9, rows: 6, span: 280, pins: [0, 2, 4, 6, 8], bay: [151, 64], drift: -54, lift: 18, slope: -20 },
];

export const FREE_PLAY = {
  ...LEVELS[0],
  name: 'Free Play',
  brief: 'Swing and slice freely. Reset whenever you want a fresh net.',
  pins: [0, 3, 6],
  sandbox: true,
};
