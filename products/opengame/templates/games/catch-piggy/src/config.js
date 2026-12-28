export const WIDTH = 390;
export const RULES = Object.freeze({
  traySize: 7,
  matchSize: 3,
  freezeTime: 9,
  fullTime: 6,
  comboTime: 4,
  points: 150,
  radius: 29,
  gravity: 950,
  boostStock: { freeze: 1, auto_match: 1, pop_out: 1 },
});

// Paint is listed from highlight to shadow, with an accent for special details.
export const TOYS = Object.freeze({
  pig: { name: 'Piggy', paint: ['#ffe0e8', '#f57fa8', '#ac3d6e', '#a23d66'] },
  bear: { name: 'Teddy', paint: ['#ffe1ab', '#d48c56', '#834832', '#ffaf67'] },
  duck: { name: 'Duck', paint: ['#fff5ae', '#ffc443', '#ad671d', '#f56d43'] },
  ball: { name: 'Beach ball', paint: ['#ccfff0', '#57cfca', '#247b8d', '#ffdc71'] },
  rocket: { name: 'Rocket', paint: ['#e9e2ff', '#aa95fa', '#573dae', '#ff8eb7'] },
  star: { name: 'Star', paint: ['#fff6bd', '#f4a654', '#a95735', '#fff0aa'] },
  frog: { name: 'Frog', paint: ['#efffaf', '#8bd665', '#397748', '#ff9e9e'] },
  robot: { name: 'Robot', paint: ['#c3edff', '#6faff0', '#3b559f', '#ffb8d2'] },
});

// Each count represents a complete triple. Pattern controls where toys enter the pile.
export const LEVELS = Object.freeze([
  { name: 'Warm-Up',   seconds: 80, seed: 183, pattern: 'spread', sets: { pig: 3, bear: 2, duck: 2, ball: 1 } },
  { name: 'Teddy Rush', seconds: 76, seed: 385, pattern: 'steps', sets: { pig: 2, bear: 3, duck: 1, ball: 2, rocket: 1 } },
  { name: 'Duck Dip', seconds: 72, seed: 730, pattern: 'valley', sets: { pig: 2, bear: 1, duck: 3, ball: 2, rocket: 2 } },
  { name: 'Rocket Rack', seconds: 70, seed: 451, pattern: 'split', sets: { pig: 2, bear: 2, duck: 2, ball: 1, rocket: 3, star: 1 } },
  { name: 'Star Shower', seconds: 68, seed: 263, pattern: 'steps', sets: { pig: 2, bear: 2, duck: 1, ball: 2, rocket: 2, star: 3 } },
  { name: 'Frog Hop', seconds: 67, seed: 106, pattern: 'valley', sets: { pig: 2, bear: 2, duck: 2, ball: 2, rocket: 1, star: 2, frog: 2 } },
  { name: 'Robot Rumble', seconds: 64, seed: 944, pattern: 'split', sets: { pig: 2, bear: 2, duck: 1, ball: 2, rocket: 2, star: 1, frog: 1, robot: 3 } },
  { name: 'Double Trouble', seconds: 62, seed: 529, pattern: 'steps', sets: { pig: 2, bear: 2, duck: 2, ball: 2, rocket: 2, star: 2, frog: 1, robot: 2 } },
  { name: 'Toy Avalanche', seconds: 61, seed: 731, pattern: 'valley', sets: { pig: 3, bear: 2, duck: 2, ball: 1, rocket: 2, star: 2, frog: 2, robot: 2 } },
  { name: 'Piggy Panic', seconds: 59, seed: 817, pattern: 'split', sets: { pig: 3, bear: 2, duck: 2, ball: 2, rocket: 2, star: 2, frog: 2, robot: 2 } },
]);

export const PAINT = Object.freeze({
  cream: '#fff2dc', ink: '#4d293e', berry: '#a72f5e', pink: '#ff90b1', ice: '#a1efff',
  rim: ['#ffdeca', '#eea3af', '#b96784'], lining: ['#995d85', '#754562', '#542e4e'],
});
