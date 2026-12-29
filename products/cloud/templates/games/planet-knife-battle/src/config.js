export const PHYSICS = {
  step: 1 / 120,
  flightTime: 0.19,
  comboTime: 1.8,
  hitAngle: Math.PI / 2,
  travelBonus: 100,
  comboBonus: 25,
  clearBonus: 300,
};

export const PALETTES = {
  drift:   ['#031f30', '#137a89', '#58f7e4', '#c8fff8'],
  relay:   ['#151738', '#5550a6', '#a99aff', '#ebe3ff'],
  ember:   ['#33111e', '#ab403f', '#ff9e60', '#ffe5ae'],
  jade:    ['#091e26', '#16855f', '#7efba4', '#e3ffc7'],
  pulse:   ['#2d102e', '#943e89', '#fc8acb', '#ffe5f7'],
  frost:   ['#051b43', '#3866ae', '#7cd4ff', '#e2f6ff'],
  halo:    ['#332015', '#997434', '#fbd477', '#fff0bd'],
  flux:    ['#201044', '#7953b3', '#d086ff', '#f5deff'],
  eclipse: ['#310c22', '#9e3656', '#ff7189', '#ffe1e4'],
  zenith:  ['#09213d', '#23898d', '#84f9df', '#f1ffd8'],
};

// Obstacles are degrees clockwise from the right. Signed rotation rates are radians per second.
export const LEVELS = [
  { name: 'Neon Drift',  dagger: 'Driftglass',   palette: 'drift',   throws: 5, pins: [235],                speed: 1.10, wave: 0,    tempo: 0,    clearance: .20 },
  { name: 'Ion Relay',   dagger: 'Ion Needle',   palette: 'relay',   throws: 6, pins: [25, 215],            speed: 1.36, wave: .25,  tempo: 1.33, clearance: .20 },
  { name: 'Ember Wake',  dagger: 'Cinder Fang',   palette: 'ember',   throws: 7, pins: [5, 153, 260],        speed: -1.52, wave: .39, tempo: 1.58, clearance: .19 },
  { name: 'Jade Current',dagger: 'Viridian Edge', palette: 'jade',    throws: 7, pins: [28, 145, 262],       speed: 1.55, wave: 1.24, tempo: 1.70, clearance: .19 },
  { name: 'Rose Pulse',  dagger: 'Rose Shiv',     palette: 'pulse',   throws: 8, pins: [17, 147, 243, 321],  speed: 1.62, wave: 1.78, tempo: 1.55, clearance: .18 },
  { name: 'Blue Static', dagger: 'Static Lance',  palette: 'frost',   throws: 8, pins: [31, 158, 203, 272],  speed: -1.65, wave: 1.97, tempo: 1.78, clearance: .18 },
  { name: 'Solar Halo',  dagger: 'Helios Tooth',  palette: 'halo',    throws: 9, pins: [19, 138, 220, 292],  speed: 1.89, wave: 2.15, tempo: 1.90, clearance: .17 },
  { name: 'Violet Flux', dagger: 'Flux Stiletto', palette: 'flux',    throws: 9, pins: [7, 69, 171, 239, 314], speed: -1.90, wave: 2.40, tempo: 2.03, clearance: .17 },
  { name: 'Red Eclipse', dagger: 'Umbra Point',   palette: 'eclipse', throws: 10, pins: [18, 131, 197, 250, 317], speed: 2.03, wave: 2.60, tempo: 2.16, clearance: .16 },
  { name: 'The Zenith',  dagger: 'Zenith Blade',  palette: 'zenith',  throws: 11, pins: [2, 72, 160, 208, 268, 329], speed: -2.07, wave: 2.92, tempo: 2.30, clearance: .16 },
];

export const TAU = Math.PI * 2;
export const formatStage = (stage) => String(stage + 1).padStart(2, '0');
