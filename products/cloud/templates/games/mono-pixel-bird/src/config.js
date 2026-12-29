export const FIELD = { width: 360, height: 640, ceiling: 18, floor: 580 };
export const FLIGHT = {
  x: 105, startY: 314, radius: 10, halfHeight: 9, gravity: 960,
  flapVelocity: -337, maxFall: 500, flapCooldown: 0.105,
  firstGateX: 361, pipeWidth: 55, capOverhang: 5, perfectWindow: 23,
  step: 1 / 120, maxFrame: 0.05,
};
export const INK = {
  space: '#0b0b0e', white: '#f5f5f3', light: '#cececa',
  silver: '#a5a5a3', steel: '#656567', graphite: '#303033', black: '#080809',
};

export const STAGES = [
  { name: 'First Light', speed: 122, gap: 184, spacing: 208, centers: [314, 279, 333, 311, 250, 314] },
  { name: 'Soft Relay', speed: 130, gap: 174, spacing: 201, centers: [306, 260, 234, 292, 348, 318, 267] },
  { name: 'Signal Rise', speed: 138, gap: 164, spacing: 194, centers: [338, 292, 246, 214, 274, 332, 362] },
  { name: 'Counterbeat', speed: 147, gap: 156, spacing: 194, centers: [306, 238, 322, 394, 314, 236, 300, 354] },
  { name: 'Silver Lift', speed: 153, gap: 148, spacing: 190, centers: [358, 316, 269, 222, 253, 312, 371, 318] },
  { name: 'Night Shift', speed: 162, gap: 140, spacing: 188, centers: [283, 363, 405, 328, 248, 205, 274, 363, 303] },
  { name: 'Ghost Grid', speed: 171, gap: 133, spacing: 185, centers: [326, 265, 346, 266, 212, 285, 370, 418, 337] },
  { name: 'White Noise', speed: 178, gap: 125, spacing: 182, centers: [294, 383, 307, 235, 304, 394, 444, 355, 275, 219] },
  { name: 'Black Circuit', speed: 186, gap: 119, spacing: 180, centers: [326, 241, 184, 261, 348, 432, 359, 279, 365, 301] },
  { name: 'Zero Signal', speed: 195, gap: 112, spacing: 178, centers: [313, 403, 325, 234, 164, 249, 337, 416, 340, 249, 313] },
];
