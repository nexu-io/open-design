export const WIDTH = 360;
export const HEIGHT = 640;
export const STEP = 1 / 240;
export const BALL_RADIUS = 7;
export const MAX_SPEED = 980;
export const BALLS = 3;
export const SPAWN = { x: 326, y: 535 };

export const PALETTES = {
  ion: { primary: '#6cfeed', secondary: '#a580ff', hot: '#ff6fcf', void: '#151039' },
  solar: { primary: '#ffd48a', secondary: '#af7cff', hot: '#ff7898', void: '#27143a' },
  ice: { primary: '#8fedff', secondary: '#8499ff', hot: '#d2a8ff', void: '#101b40' },
  nova: { primary: '#ff93eb', secondary: '#9978ff', hot: '#9cfff1', void: '#291443' },
};

// Bumpers are [x, y, radius, tone index]. Rails and flippers use table coordinates.
export const STAGES = [
  { name: 'First Contact', goal: 750, gravity: 410, ramp: 43, palette: 'ion', bumpers: [[110,232,26,0],[211,223,28,1],[160,321,28,2]] },
  { name: 'Binary Drift', goal: 1200, gravity: 430, ramp: 45, palette: 'ice', bumpers: [[120,190,27,0],[218,206,27,1],[93,316,22,2],[221,332,23,0]] },
  { name: 'Solar Flare', goal: 1700, gravity: 450, ramp: 46, palette: 'solar', bumpers: [[165,172,28,0],[103,261,24,1],[222,257,26,2],[165,351,24,0]] },
  { name: 'Night Transit', goal: 2200, gravity: 463, ramp: 47, palette: 'nova', bumpers: [[111,218,23,2],[211,186,24,0],[223,288,24,1],[123,343,21,0]] },
  { name: 'Frozen Orbit', goal: 2800, gravity: 480, ramp: 48, palette: 'ice', bumpers: [[102,207,21,0],[218,210,21,1],[160,277,29,2],[97,353,19,1],[226,356,19,0]] },
  { name: 'Gravity Well', goal: 3450, gravity: 500, ramp: 49, palette: 'ion', bumpers: [[166,185,26,2],[110,252,20,0],[226,248,20,1],[166,310,27,2],[124,377,18,1]] },
  { name: 'Red Giant', goal: 4200, gravity: 520, ramp: 50, palette: 'solar', bumpers: [[108,184,22,0],[221,183,22,2],[107,281,23,2],[221,281,23,1],[162,370,24,0]] },
  { name: 'Dark Matter', goal: 5000, gravity: 542, ramp: 51, palette: 'nova', bumpers: [[165,191,31,2],[95,260,19,0],[239,259,19,1],[128,340,21,1],[197,344,21,0]] },
  { name: 'Pulsar Gate', goal: 5950, gravity: 560, ramp: 52, palette: 'ice', bumpers: [[103,199,21,1],[223,196,22,2],[161,256,25,0],[103,337,20,2],[228,337,20,1],[162,403,17,0]] },
  { name: 'Event Horizon', goal: 7000, gravity: 585, ramp: 54, palette: 'nova', bumpers: [[165,161,23,0],[107,231,21,1],[220,230,23,2],[166,292,24,0],[110,365,22,2],[218,365,22,1]] },
];

export const RAILS = [
  [35,449,35,183], [35,183,55,134], [55,134,93,111], [93,111,261,111],
  [261,111,300,130], [300,130,333,163], [333,163,343,202], [343,202,343,574],
  [310,188,305,224], [305,224,305,449], [305,449,265,500], [265,500,235,524],
  [35,449,75,500], [75,500,108,524], [35,449,35,576], [35,576,94,600],
  [305,449,305,576], [305,576,246,600],
];
export const SLINGS = [[67,416,111,477,50,465], [273,416,229,477,291,465]];
export const FLIPPERS = [
  { x: 108, y: 526, rest: .34, active: -.65 },
  { x: 235, y: 526, rest: Math.PI - .34, active: Math.PI + .65 },
];
export const FLIP_LENGTH = 54;
export const FLIP_RADIUS = 7;
export const RAMPS = [
  { x: 57, low: 296, high: 215, left: true },
  { x: 281, low: 312, high: 229, left: false },
];
