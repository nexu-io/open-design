export const TABLE = {
  width: 360,
  height: 610,
  malletRadius: 24,
  puckRadius: 11,
  playerSpeed: 1250,
  maxPuckSpeed: 1040,
  railBounce: .94,
  drag: .19,
  step: 1 / 240,
  serveDelay: .85,
};

export const PALETTE = {
  ice: '#85fff0',
  pink: '#ffa0b5',
  white: '#f2ffff',
  tealMallet: ['#b6fff4', '#30c9c3', '#104357'],
  roseMallet: ['#ffe3df', '#f27495', '#651f49'],
  puck: ['#536479', '#172334', '#060b14'],
};

// Aim error, reaction time and reach shape each opponent independently.
export const STAGES = [
  { name: 'Rookie Rink', target: 3, goal: 148, speed: 280, reaction: .24, error: 51, reach: 116 },
  { name: 'Harbor Lights', target: 3, goal: 140, speed: 310, reaction: .21, error: 44, reach: 135 },
  { name: 'Neon Drift', target: 4, goal: 136, speed: 340, reaction: .19, error: 39, reach: 151 },
  { name: 'Glass Circuit', target: 4, goal: 130, speed: 372, reaction: .17, error: 34, reach: 165 },
  { name: 'Solar Lane', target: 4, goal: 126, speed: 402, reaction: .15, error: 29, reach: 177 },
  { name: 'Night Ferry', target: 5, goal: 122, speed: 434, reaction: .135, error: 26, reach: 193 },
  { name: 'High Voltage', target: 5, goal: 116, speed: 462, reaction: .12, error: 22, reach: 207 },
  { name: 'Mirage Cup', target: 5, goal: 110, speed: 490, reaction: .105, error: 19, reach: 221 },
  { name: 'Black Ice', target: 6, goal: 106, speed: 518, reaction: .09, error: 16, reach: 235 },
  { name: 'Skyline Final', target: 7, goal: 100, speed: 550, reaction: .075, error: 12, reach: 250 },
];
