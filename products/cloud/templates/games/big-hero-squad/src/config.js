export const WIDTH = 1280;
export const HEIGHT = 720;

export const rules = {
  armor: 6,
  moveSpeed: 700,
  fireInterval: .15,
  shotSpeed: 900,
  startingEnergy: 38,
  energyPerKill: 8,
  energyPerSecond: 4,
  shieldTime: 2.8,
  beamTime: 1.25,
  comboWindow: 2.8,
};

export const palette = {
  cyan: '#67e9ff', violet: '#bca1ff', gold: '#ffd086',
  danger: '#ff715d', white: '#eeffff',
};

export const heroes = [
  { name: 'Prism', x: -41, y: 19, color: palette.violet },
  { name: 'Bulwark', x: 41, y: 19, color: palette.gold },
  { name: 'Volt', x: 0, y: 0, color: palette.cyan },
];

export const robots = {
  scout: { hp: 3, radius: 23, speed: 140, color: '#ff9c65', points: 100 },
  gunner: { hp: 6, radius: 28, speed: 86, color: '#f680c1', points: 180, fire: 1.8 },
  guard: { hp: 11, radius: 34, speed: 65, color: '#f6c76e', points: 280, fire: 2.4 },
  ace: { hp: 7, radius: 26, speed: 120, color: '#e9a1ff', points: 240, fire: 1.45 },
  boss: { hp: 100, radius: 76, speed: 92, color: '#ff735e', points: 1600, fire: 1.22 },
};

// Each entry is [enemy, lane, delay from the start of the wave, horizontal drift].
const row = (enemy, lanes, stagger = .16, drift = 0, delay = 0) =>
  lanes.map((lane, index) => [enemy, lane, delay + stagger * index, drift]);
const left = [.17, .29, .41];
const right = [.83, .71, .59];
const sweep = [.14, .31, .50, .69, .86];
const cross = [.22, .78, .34, .66, .50];

export const stages = [
  { name: 'Skyline Breach', brief: 'Intercept the scouts over the skyline.', tint: '#4ab6dc', waves: [
    row('scout', [.50, .37, .63]), row('scout', cross, .24),
    [...row('scout', left, .16, 58), ...row('scout', right, .20, -58), ['gunner', .50, .9, 0]],
  ] },
  { name: 'Switchyard', brief: 'Dodge aimed fire between the rail lines.', tint: '#b783eb', waves: [
    row('gunner', [.35, .65], .4), row('scout', sweep, .17, 72),
    [...row('scout', cross, .21), ...row('gunner', [.15, .85], .44, 40)],
  ] },
  { name: 'Glass District', brief: 'Break the first heavy guard formation.', tint: '#5ab9e1', waves: [
    [...row('scout', cross, .15), ['guard', .50, .85, 0]], row('gunner', [.22, .50, .78], .29, -70),
    [...row('guard', [.29, .71], .5), ...row('scout', sweep, .29)],
  ] },
  { name: 'Crosswind', brief: 'Fast aces weave through both flanks.', tint: '#759fe8', waves: [
    [...row('ace', left, .16, 115), ...row('ace', right, .20, -115)],
    [...row('gunner', [.25, .75], .16, 62), ...row('scout', sweep, .26, -65)],
    [...row('ace', cross, .22, 110), ['guard', .5, 1, 0]],
  ] },
  { name: 'Iron Gate', brief: 'A siege machine blocks the evacuation route.', tint: '#ef9667', waves: [
    [...row('guard', [.30, .70], .33, 35), ...row('ace', cross, .22, -90)],
    [...row('gunner', sweep, .22, 65), ...row('scout', cross, .16, -50)],
    [['boss', .50, 0, 220], ...row('scout', [.16, .84, .27, .73], .32)],
  ] },
  { name: 'Night Circuit', brief: 'Aces and gunners attack in overlapping passes.', tint: '#9e83f7', waves: [
    [...row('ace', cross, .16, -115), ...row('gunner', [.20, .80], .20, 30)],
    [...row('guard', [.17, .50, .83], .3, 43), ...row('ace', cross, .17, 100)],
    [...row('gunner', sweep, .24, -75), ...row('ace', sweep, .20, 120, .85)],
  ] },
  { name: 'Reactor Spine', brief: 'Heavy guards screen a second siege machine.', tint: '#68dbc8', waves: [
    [...row('guard', sweep, .31, 40), ...row('scout', cross, .14, -55)],
    [...row('ace', left, .16, 133), ...row('ace', right, .16, -133), ['gunner', .50, .6]],
    [['boss', .50, 0, 310], ...row('guard', [.20, .80], .27, 45), ...row('ace', [.33, .67], .42, 105)],
  ] },
  { name: 'Blackout', brief: 'Stay mobile under three waves of crossfire.', tint: '#628bf2', waves: [
    [...row('gunner', sweep, .14, 75), ...row('ace', cross, .15, -125, .9)],
    [...row('guard', cross, .21, 55), ...row('gunner', [.15, .50, .85], .36, -70)],
    [...row('ace', sweep, .15, 120), ...row('ace', cross, .18, -110, .95), ...row('guard', [.30, .70], .35)],
  ] },
  { name: 'Orbital Descent', brief: 'Two siege machines descend with armed escorts.', tint: '#da82c8', waves: [
    [...row('gunner', cross, .16, -75), ...row('ace', sweep, .16, 135, .8)],
    [['boss', .50, 0, 335], ...row('gunner', [.17, .83], .2, 45)],
    [['boss', .50, 0, -335], ...row('ace', cross, .23, -115, 1.25), ...row('guard', [.22, .78], .55)],
  ] },
  { name: 'Last Light', brief: 'Hold the line against the command fleet.', tint: '#f39c65', waves: [
    [...row('guard', sweep, .18, 45), ...row('ace', cross, .17, 140, 1.2)],
    [...row('gunner', sweep, .19, -76), ...row('ace', sweep, .18, 140, .9), ...row('guard', [.24, .76], .28, 0, 1.9)],
    [['boss', .50, 0, 350], ...row('guard', [.15, .85], .28, 52), ...row('ace', cross, .23, -120, 1.2)],
    [['boss', .30, 0, 145], ['boss', .70, 1.45, -145], ...row('gunner', [.13, .87, .50], .45, 35)],
  ] },
];
