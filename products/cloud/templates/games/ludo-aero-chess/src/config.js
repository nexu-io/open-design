export const TEAMS = [
  { name: 'Azure', ink: '#13459e', color: '#327cf2', light: '#c8e1ff', pad: '#e1edff' },
  { name: 'Coral', ink: '#a12e37', color: '#ee6263', light: '#ffd1c3', pad: '#ffe9df' },
  { name: 'Amber', ink: '#885009', color: '#f4af38', light: '#fff0ae', pad: '#fff1d3' },
  { name: 'Jade', ink: '#136150', color: '#31ad8c', light: '#bcf1d8', pad: '#dcf4e5' },
];

export const STAGES = [
  { name: 'First Flight', brief: 'Two fleets. Your first roll clears you for takeoff.', rivals: [2], skill: 0.20, opening: 6 },
  { name: 'Crosswind', brief: 'One rival with a plane already in the air.', rivals: [1], skill: 0.34, setup: { 1: [8] }, opening: 6 },
  { name: 'Cloud Circuit', brief: 'Two rivals enter the circuit. Watch the shared track.', rivals: [1, 3], skill: 0.46, setup: { 0: [5], 3: [8] } },
  { name: 'Shortcut Derby', brief: 'Three planes approach their express lanes.', rivals: [1, 3], skill: 0.55, setup: { 0: [13], 1: [11], 3: [14] } },
  { name: 'Rush Hour', brief: 'Four fleets share the board from the opening roll.', rivals: [1, 2, 3], skill: 0.62, opening: 6 },
  { name: 'Close Formation', brief: 'Rivals are already on your tail. Use safe runways.', rivals: [1, 2, 3], skill: 0.70, setup: { 0: [15, 4], 1: [0, 10], 2: [8], 3: [22] } },
  { name: 'Home Stretch', brief: 'The leaders are on final approach. Bring your whole fleet in.', rivals: [1, 2, 3], skill: 0.78, setup: { 0: [47, 27, 8], 1: [53, 13, 4], 2: [49, 21], 3: [51, 14] } },
  { name: 'Holding Pattern', brief: 'Every fleet has a plane home. One good landing can turn the race.', rivals: [1, 2, 3], skill: 0.84, setup: { 0: [56, 34, 19, 2], 1: [56, 44, 18, 0], 2: [56, 37, 10, 3], 3: [56, 41, 16, 4] } },
  { name: 'Skyline Cup', brief: 'The fastest rival has two planes home and two on the approach.', rivals: [1, 2, 3], skill: 0.92, setup: { 0: [56, 50, 38, 18], 1: [56, 56, 46, 32], 2: [56, 51, 40, 8], 3: [56, 54, 33, 15] } },
  { name: 'Grand Finale', brief: 'Four veteran fleets. An exact landing decides the cup.', rivals: [1, 2, 3], skill: 1, setup: { 0: [56, 56, 48, 36], 1: [56, 56, 53, 43], 2: [56, 56, 50, 46], 3: [56, 56, 51, 41] } },
];

export const RULES = {
  fleetSize: 4, launch: 6, approach: 50, finish: 56,
  shortcuts: { 4: 8, 16: 28, 28: 32, 40: 44 },
  rollTime: 0.36, rivalDelay: 0.40, passDelay: 0.48, hopTime: 0.105, flightTime: 0.38,
  points: { launch: 40, hop: 80, express: 150, bump: 120, home: 250, win: 400 },
};

export function rotate([x, y], team) {
  for (let turn = 0; turn < team; turn++) [x, y] = [14 - y, x];
  return [x, y];
}

const quadrant = [[6,13],[6,12],[6,11],[6,10],[6,9],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8],[0,7],[0,6]];
export const TRACK = TEAMS.flatMap((_, team) => quadrant.map(cell => rotate(cell, team)));
export const trackIndex = (team, progress) => (team * quadrant.length + progress) % TRACK.length;
export const safe = index => index % quadrant.length === 0;

export function location(team, plane, progress) {
  if (progress < 0) return rotate([1.65 + (plane % 2) * 1.8, 10.6 + Math.floor(plane / 2) * 1.8], team);
  if (progress === RULES.finish) return rotate([6.52 + plane * 0.65, 7.78], team);
  if (progress > RULES.approach) return rotate([7, 14 - (progress - RULES.approach)], team);
  return TRACK[trackIndex(team, progress)];
}
