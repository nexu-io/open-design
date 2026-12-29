export const FIELD = Object.freeze({ halfWidth: 128, halfLength: 184, goalHalf: 48, goalHeight: 32, ballRadius: 6 });
export const RULES = Object.freeze({
  playerSpeed: 139, gravity: 340, jumpSpeed: 124, chargeTime: 0.85,
  controlRadius: 17, tackleRadius: 21, kickoffTime: 0.95, goalTime: 1.35,
});

export const TEAMS = {
  home: { light: '#c8fbff', color: '#39ddf2', mid: '#1b98ba', dark: '#174057', trim: '#e4fcff' },
  away: { light: '#fff0b7', color: '#ffae53', mid: '#dc6931', dark: '#662e32', trim: '#fff8e6' },
};

// Press measures how quickly the rival closes space. Curve is the arena's crosswind.
export const STAGES = [
  { name: 'First Touch', time: 50, target: 2, speed: 76, press: .35, accuracy: .28, goal: 53, curve: 0, turf: ['#254f42', '#20483c'], accent: '#aafb67' },
  { name: 'Neon Kickoff', time: 47, target: 2, speed: 85, press: .47, accuracy: .37, goal: 50, curve: 0, turf: ['#204e48', '#1d4441'], accent: '#6ceacf' },
  { name: 'Crosswind', time: 48, target: 2, speed: 93, press: .54, accuracy: .43, goal: 49, curve: 22, turf: ['#2a5059', '#24444f'], accent: '#83e9ff', condition: 'Crosswind' },
  { name: 'Iron Gate', time: 49, target: 2, speed: 101, press: .58, accuracy: .49, goal: 43, curve: 0, turf: ['#35494f', '#293d44'], accent: '#edca94', condition: 'Narrow goals' },
  { name: 'Quick Counter', time: 45, target: 3, speed: 108, press: .66, accuracy: .55, goal: 49, curve: 0, turf: ['#344b3a', '#293f34'], accent: '#e2f76d' },
  { name: 'Night Shift', time: 46, target: 3, speed: 114, press: .72, accuracy: .61, goal: 46, curve: -18, turf: ['#323d57', '#28334a'], accent: '#bbaaff', condition: 'Crosswind' },
  { name: 'The Squeeze', time: 43, target: 3, speed: 120, press: .79, accuracy: .66, goal: 41, curve: 0, turf: ['#3d4b36', '#313e30'], accent: '#eff58e', condition: 'Narrow goals' },
  { name: 'Overdrive', time: 43, target: 3, speed: 128, press: .85, accuracy: .72, goal: 45, curve: 26, turf: ['#443e51', '#393348'], accent: '#ffb0d4', condition: 'Crosswind' },
  { name: 'Last Light', time: 40, target: 3, speed: 134, press: .91, accuracy: .78, goal: 43, curve: -25, turf: ['#4a4538', '#3a382e'], accent: '#ffcb85', condition: 'Crosswind' },
  { name: 'Cage Final', time: 43, target: 3, speed: 140, press: .98, accuracy: .86, goal: 40, curve: 0, turf: ['#294c4e', '#233d44'], accent: '#caff6a', condition: 'Narrow goals' },
];

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
