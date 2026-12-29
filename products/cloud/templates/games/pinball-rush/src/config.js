export const WIDTH = 400;
export const HEIGHT = 712;
export const BALL_RADIUS = 8;
export const BALLS_PER_TABLE = 3;
export const STEP = 1 / 240;

export const physics = {
  gravity: 545,
  drag: 0.18,
  speedCap: 1130,
  bumperKick: 340,
  wallBounce: 0.83,
  comboWindow: 2.65,
  flipSpeed: 19,
  restAngle: 0.31,
  raisedAngle: -0.48,
};

export const flipper = { x: 101, y: 594, length: 71, radius: 9 };
export const shooter = { x: 365, y: 620 };

// Coordinates are in board units. Rails are shared by all tables.
export const outerRail = [
  [29, 459], [29, 168], [35, 136], [49, 111], [72, 90], [100, 80],
  [298, 80], [326, 90], [351, 109], [370, 135], [381, 164], [381, 633],
];
export const innerRail = [[345, 181], [345, 445], [333, 495], [305, 553], [267, 588]];
export const apronRail = [[29, 459], [40, 497], [66, 552], [107, 588]];
export const slings = [
  [[63, 447], [79, 490], [112, 539], [76, 510], [63, 447]],
  [[312, 447], [296, 490], [263, 539], [299, 510], [312, 447]],
];
export const inlays = [
  [143, 489], [187, 509], [231, 489],
];

const palettes = {
  violet: { main: '#c77cff', cool: '#66eeff', hot: '#ff89da', dark: '#362050' },
  cyan: { main: '#4fe8ff', cool: '#9fafef', hot: '#ff9ddb', dark: '#153b52' },
  sunset: { main: '#ff9975', cool: '#86f4eb', hot: '#ffc86d', dark: '#48203e' },
  jade: { main: '#75efbc', cool: '#87dbff', hot: '#ffcfa4', dark: '#133849' },
  rose: { main: '#ff8bb0', cool: '#b89fff', hot: '#ffce7d', dark: '#47203f' },
};

// Bumpers are [x, y, radius, optional color role]. Targets and posts are [x, y].
export const levels = [
  { name: 'Neon Run', goal: 1800, shots: 1, palette: palettes.violet, bumpers: [[119, 218, 25], [251, 218, 25, 'cool'], [185, 321, 32, 'hot']], targets: [[145, 144], [185, 137], [225, 144]], posts: [[96, 354], [276, 354]] },
  { name: 'Blue Shift', goal: 2600, shots: 1, palette: palettes.cyan, bumpers: [[185, 195, 32], [105, 285, 24, 'cool'], [266, 311, 27, 'hot']], targets: [[76, 176], [295, 180], [185, 396]], posts: [[145, 374], [226, 370]] },
  { name: 'Heatwave', goal: 3400, shots: 1, palette: palettes.sunset, bumpers: [[106, 203, 24], [267, 203, 24, 'hot'], [143, 306, 26, 'cool'], [230, 306, 26]], targets: [[145, 144], [185, 136], [225, 144]], posts: [[185, 387], [284, 376]] },
  { name: 'Aftershock', goal: 4200, shots: 1, palette: palettes.rose, bumpers: [[242, 177, 24], [189, 256, 27, 'cool'], [134, 347, 30, 'hot']], targets: [[86, 190], [99, 238], [272, 353], [284, 399]], posts: [[79, 330], [268, 262]] },
  { name: 'Gridlock', goal: 5100, shots: 2, palette: palettes.jade, bumpers: [[114, 224, 23, 'cool'], [257, 224, 23], [114, 342, 23], [257, 342, 23, 'hot']], targets: [[185, 143], [185, 219], [185, 285], [185, 350]], posts: [[70, 289], [304, 293]] },
  { name: 'Night Drive', goal: 6100, shots: 2, palette: palettes.violet, bumpers: [[128, 173, 27], [245, 236, 33, 'hot'], [133, 357, 25, 'cool']], targets: [[233, 141], [279, 152], [73, 268], [303, 326], [209, 399]], posts: [[171, 265], [265, 374]] },
  { name: 'Cold Snap', goal: 7100, shots: 3, palette: palettes.cyan, bumpers: [[103, 205, 23], [270, 205, 23, 'cool'], [185, 278, 29], [186, 380, 23, 'hot']], targets: [[148, 147], [222, 147], [80, 348], [290, 349]], posts: [[117, 288], [252, 288]] },
  { name: 'Pulse Circuit', goal: 8200, shots: 3, palette: palettes.rose, bumpers: [[185, 171, 25, 'cool'], [100, 255, 23], [270, 255, 23], [220, 359, 28, 'hot']], targets: [[87, 165], [286, 166], [185, 245], [114, 352], [156, 403]], posts: [[72, 403], [296, 392]] },
  { name: 'Solar Flare', goal: 9400, shots: 4, palette: palettes.sunset, bumpers: [[105, 220, 22, 'cool'], [268, 220, 22], [135, 313, 24], [237, 313, 24], [186, 405, 25, 'hot']], targets: [[110, 148], [159, 150], [212, 150], [262, 148]], posts: [[77, 381], [295, 381]] },
  { name: 'Overdrive', goal: 10800, shots: 4, palette: palettes.violet, bumpers: [[187, 181, 28], [103, 256, 22, 'cool'], [272, 256, 22, 'cool'], [120, 369, 25], [254, 369, 25, 'hot']], targets: [[102, 150], [271, 150], [162, 289], [210, 289], [187, 420]], posts: [[75, 332], [301, 330]] },
];
