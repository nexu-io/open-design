export const FIELD = {
  width: 960, height: 540, floor: 426, leftGoal: 102, rightGoal: 858,
  goalHeight: 101, goalDepth: 62, ballRadius: 13, gravity: 1120,
};

export const PLAYER = {
  speed: 292, acceleration: 2150, jump: 520, radius: 26, headHeight: 67,
  kickReach: 79, kickHeight: 76, kickDuration: 0.28, kickWindow: 0.15,
};

export const OVERTIME_SECONDS = 20;

export const TEAMS = [
  { light: '#bdfce6', main: '#31c7a6', dark: '#146960', shorts: '#194651', skin: '#cf8f63', hair: '#332629', trim: '#ffdf8c', number: '7' },
  { light: '#ffd1a3', main: '#f77562', dark: '#a83247', shorts: '#482b4f', skin: '#9b604b', hair: '#271c2b', trim: '#ffe4ac', number: '9' },
];

// Speed is relative to the player. Pressure sets the furthest point the CPU can pursue.
export const STAGES = [
  { name: 'Cove Kickoff',     seconds: 55, target: 2, speed: .57, pressure: .53, reaction: .28, jump: .59, shot: .61, tint: '#47b4bf' },
  { name: 'Boardwalk Derby',  seconds: 55, target: 2, speed: .62, pressure: .49, reaction: .25, jump: .64, shot: .66, tint: '#42a8cd' },
  { name: 'Palm Cup',         seconds: 58, target: 3, speed: .67, pressure: .45, reaction: .22, jump: .70, shot: .71, tint: '#43ac92' },
  { name: 'High Tide',        seconds: 56, target: 3, speed: .72, pressure: .42, reaction: .20, jump: .76, shot: .75, tint: '#378aca' },
  { name: 'Coral Clash',      seconds: 52, target: 3, speed: .77, pressure: .38, reaction: .18, jump: .81, shot: .79, tint: '#cb7c78' },
  { name: 'Trade Winds',      seconds: 50, target: 3, speed: .82, pressure: .35, reaction: .16, jump: .86, shot: .82, tint: '#478fc7' },
  { name: 'Sunset Semifinal', seconds: 53, target: 4, speed: .87, pressure: .31, reaction: .14, jump: .91, shot: .85, tint: '#d8786a' },
  { name: 'Floodlight Cup',   seconds: 50, target: 4, speed: .92, pressure: .28, reaction: .12, jump: .95, shot: .89, tint: '#5475b4' },
  { name: 'Breakwater Final', seconds: 47, target: 4, speed: .97, pressure: .23, reaction: .10, jump: .99, shot: .93, tint: '#6a75bd' },
  { name: 'Champion Coast',   seconds: 44, target: 4, speed: 1.04, pressure: .19, reaction: .08, jump: 1.04, shot: .97, tint: '#ae6bac' },
];

export const BRIDGE_PHASE = { title: 'ready', victory: 'win', gameover: 'loss' };
