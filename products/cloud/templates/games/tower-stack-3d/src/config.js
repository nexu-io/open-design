export const TUNING = {
  floorHeight: 0.46,
  maxStep: 0.05,
  growthEvery: 3,
  growthSize: 0.36,
  minimumOverlap: 0.035,
  floorPoints: 100,
  perfectBonus: 50,
  growthBonus: 100,
};

export const PALETTES = [
  ['#624bff', '#965cff', '#ef67cc', '#ff8c88', '#ffc26e'],
  ['#6653ff', '#526fff', '#439ffc', '#4cddd9', '#a4f5b7'],
  ['#7850ee', '#ba5ded', '#ff679d', '#ff967e', '#ffcd81'],
  ['#354ce8', '#7046ff', '#b24af5', '#f65dba', '#ffaae0'],
  ['#285ada', '#3576fa', '#24b8e8', '#37dcc0', '#a0ed8b'],
];

// Speed is world units per second; ease blends linear travel with a sine wave.
export const STAGES = [
  { name: 'First Light', goal:  6, width: 2.70, speed: 2.30, tolerance: 0.180, reach: 3.15, ease: 0.00, axes: 'xz',   palette: 0 },
  { name: 'Sunbeam',     goal:  7, width: 2.65, speed: 2.65, tolerance: 0.165, reach: 3.20, ease: 0.00, axes: 'xz',   palette: 1 },
  { name: 'Sundial',     goal:  8, width: 2.60, speed: 2.90, tolerance: 0.155, reach: 3.25, ease: 0.18, axes: 'xxzz', palette: 2 },
  { name: 'Afterglow',   goal:  9, width: 2.55, speed: 3.15, tolerance: 0.145, reach: 3.30, ease: 0.25, axes: 'zx',   palette: 3 },
  { name: 'Crosswind',   goal: 10, width: 2.50, speed: 3.35, tolerance: 0.135, reach: 3.35, ease: 0.00, axes: 'xzzx', palette: 4 },
  { name: 'Blue Hour',   goal: 11, width: 2.45, speed: 3.55, tolerance: 0.125, reach: 3.30, ease: 0.35, axes: 'zzx',  palette: 1 },
  { name: 'Helix',       goal: 12, width: 2.40, speed: 3.80, tolerance: 0.115, reach: 3.35, ease: 0.22, axes: 'xxzxz',palette: 2 },
  { name: 'Nightfall',   goal: 13, width: 2.35, speed: 4.05, tolerance: 0.105, reach: 3.40, ease: 0.38, axes: 'zxzzx',palette: 3 },
  { name: 'Ion Drift',   goal: 14, width: 2.30, speed: 4.25, tolerance: 0.095, reach: 3.40, ease: 0.40, axes: 'xzz',  palette: 4 },
  { name: 'Stratos',     goal: 16, width: 2.25, speed: 4.50, tolerance: 0.090, reach: 3.45, ease: 0.50, axes: 'zxxz', palette: 0 },
];
