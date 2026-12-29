export const PALETTES = {
  pearl: [164, 192, 226, 269, 312],
  dawn: [354, 19, 43, 314, 284],
  lagoon: [139, 163, 182, 208, 237],
  violet: [196, 235, 258, 283, 319],
  corona: [29, 45, 336, 301, 189],
};

export const PHYSICS = {
  count: 25,
  pullRange: 122,
  pullForce: 290,
  heldGrowth: 1.48,
  pulseTime: 0.6,
  pickupPadding: 13,
  scorePerFusion: 100,
};

export const AMBIENT = { name: 'Free Drift', palette: 'pearl', drift: 1, pull: 1, formation: 'orbit' };

export const STAGES = [
  { name: 'First Light', palette: 'pearl', formation: 'orbit', goal: 700, seconds: 45, drift: 0.85, pull: 1.12 },
  { name: 'Afterglow', palette: 'dawn', formation: 'bands', goal: 1000, seconds: 44, drift: 0.95, pull: 1.1 },
  { name: 'Tidal Pool', palette: 'lagoon', formation: 'eddies', goal: 1350, seconds: 43, drift: 1.05, pull: 1.08 },
  { name: 'Violet Drift', palette: 'violet', formation: 'orbit', goal: 1900, seconds: 42, drift: 1.12, pull: 1.04 },
  { name: 'Sun Dogs', palette: 'corona', formation: 'eddies', goal: 2500, seconds: 41, drift: 1.2, pull: 1 },
  { name: 'Soft Gravity', palette: 'lagoon', formation: 'bands', goal: 3300, seconds: 40, drift: 1.28, pull: 0.96 },
  { name: 'Night Bloom', palette: 'violet', formation: 'eddies', goal: 4200, seconds: 39, drift: 1.36, pull: 0.93 },
  { name: 'Double Halo', palette: 'dawn', formation: 'orbit', goal: 5200, seconds: 38, drift: 1.44, pull: 0.9 },
  { name: 'Blue Shift', palette: 'pearl', formation: 'bands', goal: 6400, seconds: 37, drift: 1.52, pull: 0.86 },
  { name: 'Event Horizon', palette: 'corona', formation: 'orbit', goal: 7800, seconds: 36, drift: 1.65, pull: 0.82 },
];

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
