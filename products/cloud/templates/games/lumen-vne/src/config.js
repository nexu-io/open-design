export const FIELD = { width: 1280, height: 720, left: 43, right: 1237, top: 109, bottom: 671 };
export const RULES = {
  maxLight: 100, speed: 265, draftEvery: 8, maxStep: 0.05,
  dashCooldown: 3.2, dashTime: 0.19, dashSpeed: 720, dashCost: 5,
  moteLight: 5, moteLife: 10, comboTime: 2.6, contactDelay: 0.68,
  maxEnemies: 76, maxMotes: 95,
};

export const PALETTE = {
  light: '#71ffe0', bright: '#f1fff9', amber: '#ffcc81', backdrop: '#071118',
  shade: '#d384aa', skitter: '#fa957a', bulwark: '#b998ff', warden: '#ffc480',
};

export const ENEMIES = {
  shade:   { hp: 22, speed: 72, radius: 15, damage: 12, score: 90 },
  skitter: { hp: 14, speed: 133, radius: 10, damage: 9, score: 120 },
  bulwark: { hp: 74, speed: 44, radius: 23, damage: 19, score: 220 },
  warden:  { hp: 245, speed: 67, radius: 32, damage: 24, score: 650 },
};

// Each wave sets cadence, entry formation and the repeating enemy roster.
export const STAGES = [
  { name: 'The Last Signal', zone: 'Relay outskirts', time: 32, drain: 1.65, waves: [
    [0, 1.35, 'sides', 'shade'], [11, 1.05, 'corners', 'shade skitter'], [22, 0.88, 'sides', 'shade skitter bulwark'],
  ] },
  { name: 'Glass Causeway', zone: 'Eastern crossing', time: 36, drain: 1.8, waves: [
    [0, 1.12, 'sides', 'skitter shade'], [12, .94, 'cross', 'skitter shade'], [25, .76, 'corners', 'skitter skitter bulwark'],
  ] },
  { name: 'Hollow Market', zone: 'Sunken district', time: 39, drain: 1.93, waves: [
    [0, 1.22, 'corners', 'bulwark shade shade'], [13, .86, 'cross', 'shade skitter'], [27, .72, 'sweep', 'shade bulwark skitter'],
  ] },
  { name: 'Ash Meridian', zone: 'Signal avenue', time: 42, drain: 2.08, waves: [
    [0, .96, 'sweep', 'shade skitter'], [14, .83, 'sides', 'bulwark skitter'], [29, .66, 'cross', 'skitter shade bulwark'],
  ] },
  { name: 'The Pale Gate', zone: 'Outer perimeter', time: 45, drain: 2.2, warden: 30, waves: [
    [0, .94, 'cross', 'shade bulwark'], [15, .74, 'corners', 'skitter shade'], [30, .92, 'sides', 'bulwark shade skitter'],
  ] },
  { name: 'Low Orbit', zone: 'Transit loop', time: 48, drain: 2.3, waves: [
    [0, .9, 'sweep', 'skitter skitter shade'], [16, .77, 'corners', 'bulwark shade skitter'], [33, .58, 'sweep', 'skitter bulwark shade'],
  ] },
  { name: 'Black Orchard', zone: 'Overgrown exchange', time: 51, drain: 2.44, waves: [
    [0, .92, 'corners', 'bulwark shade'], [17, .69, 'sides', 'skitter shade bulwark'], [35, .6, 'cross', 'bulwark skitter bulwark shade'],
  ] },
  { name: 'Dead Frequency', zone: 'Broken uplink', time: 54, drain: 2.55, warden: 34, waves: [
    [0, .84, 'cross', 'skitter bulwark shade'], [18, .68, 'sweep', 'shade skitter bulwark'], [37, .6, 'corners', 'skitter skitter bulwark'],
  ] },
  { name: 'Night Tide', zone: 'Flood channel', time: 57, drain: 2.65, waves: [
    [0, .8, 'sweep', 'bulwark skitter shade'], [19, .63, 'cross', 'skitter bulwark skitter'], [38, .49, 'sides', 'bulwark shade skitter'],
  ] },
  { name: 'First Light', zone: 'Dawn aperture', time: 61, drain: 2.8, warden: 37, waves: [
    [0, .77, 'corners', 'bulwark skitter'], [20, .57, 'sides', 'bulwark shade skitter'], [41, .47, 'sweep', 'skitter bulwark skitter shade'],
  ] },
].map(stage => ({
  ...stage, waves: stage.waves.map(([start, interval, formation, roster]) => ({ start, interval, formation, roster: roster.split(' ') })),
}));

export const WEAPONS = {
  needle:  { name: 'Photon Needle', info: 'Fires a fast bolt at the nearest shadow.', color: '#71ffe0', delay: .56, range: 445, damage: 17 },
  halo:    { name: 'Halo Wave', info: 'Pushes back every shadow near you.', color: '#8ef4ff', delay: 1.55, range: 157, damage: 22 },
  prism:   { name: 'Prism Lance', info: 'Pierces every shadow along its beam.', color: '#ecd1ff', delay: 1.35, range: 520, damage: 29 },
  arc:     { name: 'Storm Arc', info: 'Lightning jumps between nearby shadows.', color: '#afbcff', delay: 1.2, range: 275, damage: 20 },
  orbit:   { name: 'Orbit Blades', info: 'Twin blades cut shadows as they circle you.', color: '#b7ff99', delay: .42, range: 103, damage: 17 },
  scatter: { name: 'Sunburst', info: 'Fires a wide fan of searing bolts.', color: '#ffcc81', delay: .95, range: 305, damage: 14 },
  flare:   { name: 'Falling Star', info: 'Marks a shadow for a delayed blast.', color: '#ffa3ab', delay: 1.8, range: 440, damage: 38 },
  well:    { name: 'Gravity Well', info: 'Pulls shadows together in a lingering field.', color: '#d8a5ff', delay: 2.35, range: 360, damage: 10 },
};

export const UPGRADES = {
  reserve:  { name: 'Deep Reserve', info: '+18 maximum light and +18 current light.', stat: 'maxLight', amount: 18, heal: 18 },
  seal:     { name: 'Vacuum Seal', info: 'Reduce light drain by 12%.', stat: 'drain', scale: .88 },
  drive:    { name: 'Ion Drive', info: 'Move 12% faster.', stat: 'speed', scale: 1.12 },
  focus:    { name: 'Fine Focus', info: 'Deal 15% more weapon damage.', stat: 'damage', scale: 1.15 },
  clock:    { name: 'Hot Clock', info: 'Fire 12% more often.', stat: 'cooldown', scale: 1 / 1.12 },
  optics:   { name: 'Long Lens', info: 'Extend weapon reach by 14%.', stat: 'range', scale: 1.14 },
  magnet:   { name: 'Shard Magnet', info: 'Draw in light motes from farther away.', stat: 'magnet', amount: 34 },
  shell:    { name: 'Ceramic Shell', info: 'Lose 15% less light on contact.', stat: 'armor', scale: .85 },
  cells:    { name: 'Fast Cells', info: 'Recharge dash 20% faster.', stat: 'dashCooldown', scale: 1 / 1.2 },
  recycler: { name: 'Recycler', info: 'Recover 2 more light from each mote.', stat: 'mote', amount: 2 },
  spark:    { name: 'Spare Spark', info: 'Restore 34 light immediately.', heal: 34 },
  synth:    { name: 'Light Synthesis', info: 'Regenerate 0.4 light each second.', stat: 'regen', amount: .4 },
  seeker:   { name: 'Lucky Circuit', info: 'Gain 10% critical hit chance.', stat: 'crit', amount: .1 },
};

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
