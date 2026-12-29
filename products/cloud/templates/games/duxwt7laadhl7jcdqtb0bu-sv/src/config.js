export const TAU = Math.PI * 2;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export const CORE = {
  restEnergy: .06,
  initialParticles: 3,
  maxParticles: 8,
  maxFrame: .05,
  tapSeconds: .19,
  doubleTapMs: 270,
  swipePixels: 16,
  dischargeRate: 1.25
};

export const PALETTES = [
  { name: 'Ion', light: '#c5fff6', glow: '#58f8ef', deep: '#3267f0', accent: '#ff85ce' },
  { name: 'Flux', light: '#fff1d1', glow: '#ffb962', deep: '#e04b63', accent: '#ffe86e' },
  { name: 'Violet', light: '#f7dbff', glow: '#c18bff', deep: '#6755ff', accent: '#83ffec' },
  { name: 'Prism', light: '#fafed1', glow: '#c1fb6b', deep: '#299a76', accent: '#86caff' }
];

// Each pair defines the low and high energy limits for one pulse. Patterns repeat.
export const STAGES = [
  { name: 'First Contact', seconds: 35, goal: 4, rate: .56, bands: [[.42, .75]], pitch: 130.81 },
  { name: 'Blue Circuit', seconds: 34, goal: 5, rate: .62, bands: [[.46, .74], [.56, .81]], pitch: 146.83 },
  { name: 'Slipstream', seconds: 32, goal: 5, rate: .68, bands: [[.59, .82], [.39, .64], [.50, .73]], pitch: 164.81 },
  { name: 'Double Echo', seconds: 32, goal: 6, rate: .70, bands: [[.42, .63], [.67, .86]], pitch: 155.56 },
  { name: 'Neon Current', seconds: 31, goal: 6, rate: .76, bands: [[.60, .80], [.50, .70], [.70, .88]], pitch: 174.61 },
  { name: 'Phase Shift', seconds: 30, goal: 7, rate: .79, bands: [[.37, .56], [.56, .74], [.72, .89], [.48, .65]], pitch: 196 },
  { name: 'Redline', seconds: 29, goal: 7, rate: .86, bands: [[.74, .90], [.62, .77], [.78, .93]], pitch: 207.65 },
  { name: 'Counterwave', seconds: 28, goal: 8, rate: .90, bands: [[.70, .85], [.36, .52], [.62, .77], [.46, .60]], pitch: 220 },
  { name: 'Pulse Tower', seconds: 27, goal: 8, rate: .94, bands: [[.42, .56], [.53, .67], [.65, .79], [.76, .90]], pitch: 233.08 },
  { name: 'White Frequency', seconds: 26, goal: 9, rate: 1.02, bands: [[.79, .91], [.48, .61], [.65, .78], [.38, .51], [.72, .85]], pitch: 261.63 }
];
