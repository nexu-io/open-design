export const VIEW_WIDTH = 390;
export const PLAYER_X = 91;
export const RULES = {
  step: 1 / 120,
  slideSpeed: 0.72,
  acceleration: 1050,
  jumpSpeed: 495,
  gravity: 1510,
  slideHeight: 24,
  runHeight: 61,
  halfWidth: 10,
  jumpNear: 55,
  jumpFar: 104,
  bladeClearance: 34,
  bladeTiming: 115,
  panClearance: 17,
  burnerSpeed: 0.9,
  finishBuffer: 410,
  comboCap: 6,
};

export const HAZARDS = {
  knife: { label: 'KNIFE', instruction: 'HOLD TO SLIDE', color: '#ffe393', halfWidth: 27, points: 100 },
  pan: { label: 'HOT PAN', instruction: 'RELEASE IN GOLD', color: '#ffc068', halfWidth: 29, points: 150 },
  burner: { label: 'BURNER', instruction: 'RELEASE TO SPRINT', color: '#99f4e6', halfWidth: 31, points: 125 },
};

// Distances are from the start of each stage, in logical canvas pixels.
const knife = 'knife';
const pan = 'pan';
const burner = 'burner';
const courses = [
  ['Prep Station', 242, '#419486', [[550, knife], [1020, knife], [1470, pan], [1940, knife], [2390, pan]]],
  ['Sizzle Line', 250, '#d3874d', [[545, pan], [980, knife], [1400, burner], [1810, pan], [2220, burner], [2620, knife]]],
  ['Brunch Rush', 259, '#c36e60', [[530, knife], [890, pan], [1280, pan], [1640, burner], [2020, knife], [2380, burner], [2760, pan]]],
  ['The Skillet', 269, '#438f95', [[510, pan], [890, burner], [1240, pan], [1580, knife], [1890, burner], [2250, pan], [2610, knife], [2925, pan]]],
  ['Double Chop', 280, '#aa6a85', [[505, knife], [770, knife], [1100, pan], [1430, burner], [1780, knife], [2050, knife], [2370, pan], [2720, burner]]],
  ['Smoke Break', 288, '#648c6d', [[500, burner], [825, pan], [1135, knife], [1470, burner], [1790, burner], [2095, pan], [2450, knife], [2740, pan], [3090, burner]]],
  ['Flash Fry', 298, '#bb7751', [[495, pan], [805, pan], [1125, knife], [1405, burner], [1700, knife], [1950, pan], [2260, burner], [2555, pan], [2870, knife]]],
  ['Short Order', 304, '#5f819e', [[490, knife], [720, burner], [970, pan], [1270, knife], [1495, knife], [1740, pan], [2040, burner], [2325, pan], [2620, knife], [2860, burner]]],
  ['Kitchen Blitz', 313, '#914f69', [[475, burner], [735, knife], [975, pan], [1250, burner], [1490, pan], [1775, knife], [1995, burner], [2240, knife], [2450, pan], [2730, pan], [3015, burner]]],
  ['Last Call', 325, '#a34d4e', [[470, knife], [690, pan], [970, burner], [1200, knife], [1405, knife], [1620, pan], [1900, pan], [2200, burner], [2425, knife], [2635, pan], [2920, burner], [3150, knife]]],
];

export const LEVELS = courses.map(([name, speed, accent, recipe]) => ({
  name, speed, accent,
  hazards: recipe.map(([x, type]) => ({ x, type, ...HAZARDS[type] })),
  length: recipe.at(-1)[0] + RULES.finishBuffer,
}));

export const PALETTE = {
  ink: '#182e2b',
  cream: '#fff3d3',
  gold: '#ffd56b',
  mint: '#a3efcb',
  coral: '#ff785d',
  shadow: '#351e20',
  wood: ['#f1bc78', '#c8804c', '#875039', '#462c32'],
};
