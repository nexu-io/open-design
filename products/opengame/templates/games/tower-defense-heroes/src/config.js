export const WIDTH = 400;
export const HEIGHT = 820;
export const STARTING_HEALTH = 12;

export const PALETTE = {
  gold: '#f4c678',
  mint: '#82e3bb',
};

export const HEROES = {
  archer: {
    name: 'Archer', role: 'Long range', price: 65, color: '#84e6ad', shade: '#267258',
    range: 113, damage: 21, interval: .63,
    branches: [
      { name: 'Sharpshot', detail: 'More damage and range', damage: 1.7, reach: 19 },
      { name: 'Quickdraw', detail: 'Much faster shots', cadence: .55 },
    ],
  },
  mage: {
    name: 'Mage', role: 'Area damage', price: 85, color: '#b9a8ff', shade: '#5a4ca0',
    range: 91, damage: 26, interval: 1.08, splash: 35,
    branches: [
      { name: 'Starfall', detail: 'Stronger and wider blast', damage: 1.55, splash: 17 },
      { name: 'Frostbind', detail: 'Slows enemies in the blast', slow: true, cadence: .82 },
    ],
  },
  knight: {
    name: 'Knight', role: 'Armor breaker', price: 75, color: '#ffc383', shade: '#a3543d',
    range: 67, damage: 43, interval: .92, pierce: true,
    branches: [
      { name: 'Sunder', detail: 'Heavier armor-piercing hits', damage: 1.8 },
      { name: 'Bulwark', detail: 'Sweeps and slows nearby foes', reach: 9, splash: 33, slow: true },
    ],
  },
};

export const ENEMIES = {
  wisp: { hp: 43, speed: 46, gold: 8, color: '#9be782', radius: 11, breach: 1 },
  runner: { hp: 36, speed: 73, gold: 9, color: '#ffad7b', radius: 9, breach: 1 },
  guard: { hp: 124, speed: 34, gold: 18, color: '#c4a5ed', radius: 14, armor: .69, breach: 2 },
  boss: { hp: 470, speed: 27, gold: 50, color: '#ff897f', radius: 20, armor: .82, breach: 4 },
};

export const MODES = {
  campaign: { name: 'Campaign', hp: 1, speed: 1, gold: 0 },
  siege: { name: 'Siege', hp: 1.24, speed: 1.08, gold: 15 },
};

const layouts = [
  {
    route: [[302, 205], [302, 251], [279, 278], [131, 278], [89, 316], [89, 372], [129, 410], [290, 410], [320, 441], [320, 477], [288, 510], [171, 510], [130, 546], [130, 584], [194, 611]],
    pads: [[252, 226], [203, 325], [125, 228], [142, 354], [246, 364], [273, 461], [186, 461], [244, 556], [79, 543]],
  },
  {
    route: [[90, 206], [81, 251], [115, 296], [270, 296], [306, 335], [306, 387], [269, 421], [139, 421], [100, 457], [100, 514], [137, 552], [249, 552], [283, 583], [253, 613]],
    pads: [[141, 243], [220, 248], [128, 347], [218, 357], [255, 475], [156, 473], [50, 487], [182, 600], [322, 546]],
  },
  {
    route: [[199, 203], [199, 247], [156, 280], [82, 280], [59, 324], [87, 372], [271, 372], [322, 413], [323, 469], [280, 506], [129, 506], [89, 548], [103, 589], [186, 612]],
    pads: [[137, 228], [231, 294], [98, 323], [168, 423], [265, 430], [230, 549], [140, 559], [325, 552], [62, 465]],
  },
  {
    route: [[310, 202], [285, 245], [220, 258], [131, 258], [82, 292], [79, 355], [117, 397], [236, 397], [283, 433], [283, 478], [251, 515], [145, 515], [111, 552], [146, 590], [230, 612]],
    pads: [[212, 211], [131, 306], [204, 321], [132, 448], [333, 430], [224, 458], [61, 525], [200, 560], [310, 554]],
  },
  {
    route: [[76, 207], [122, 242], [275, 242], [321, 280], [321, 323], [280, 361], [124, 361], [74, 406], [74, 463], [115, 500], [276, 500], [307, 539], [280, 578], [224, 611]],
    pads: [[102, 301], [188, 290], [265, 295], [135, 420], [228, 412], [159, 552], [251, 547], [345, 425], [78, 554]],
  },
];

const stages = [
  ['Glimmerwood', 'The old forest road', 0, '#5de3ad', 220, ['wwwww', 'wrwwrw', 'gwwrrwg']],
  ['Thorncross', 'A narrow woodland pass', 1, '#9ddd83', 225, ['wrwwrw', 'rwwgrwr', 'gwwrrwgr']],
  ['Moonwell', 'Ruins beneath the silver moon', 2, '#89baff', 235, ['wwrrwwg', 'rgrwwgr', 'grrrgwrg']],
  ['Copperfen', 'The marsh causeway', 3, '#ffc079', 240, ['rwwrgrw', 'ggwrrgww', 'rrggrrwg', 'grwwgrgb']],
  ['Hollowmere', 'Beneath the drowned boughs', 4, '#74e9cb', 250, ['wrgrwgrw', 'grrwrgg', 'ggrwrgrw', 'gwgrgrgb']],
  ['Briarwatch', 'The western rampart', 0, '#d2e78a', 260, ['grwwrgrw', 'rrrggwgr', 'gwgwrrgrg', 'grrggrgb']],
  ['Witchlight', 'Across the haunted glade', 2, '#bb9dff', 270, ['rrgwrgrg', 'grrrggrw', 'ggwrgrgrr', 'ggrgrwgb']],
  ['Emberfall', 'The ashwood approach', 3, '#ff997c', 275, ['grgrrgwg', 'rgrgrggr', 'ggrrggrgb', 'rggrrggrgb']],
  ['Starhold', 'The king’s last outpost', 1, '#8ccaff', 285, ['rgwgrgrrg', 'rgggrrgrg', 'ggrgrrggb', 'grgrgggrrb', 'gggrrgrgb']],
  ['Crown’s End', 'The siege of the royal gate', 4, '#ffc579', 300, ['ggrrgrrgg', 'grgggrrrg', 'ggrgrggrb', 'grggbrrggb', 'bgrggrggb']],
];

const enemyCode = { w: 'wisp', r: 'runner', g: 'guard', b: 'boss' };

export const LEVELS = stages.map(([name, subtitle, layout, color, gold, waves], index) => {
  const map = layouts[layout];
  const mirror = index >= layouts.length;
  const orient = (points) => points.map(([x, y]) => ({ x: mirror ? WIDTH - x : x, y }));
  return {
    name, subtitle, color, gold,
    points: orient(map.route),
    pads: orient(map.pads),
    waves: waves.map((wave) => Array.from(wave, (code) => enemyCode[code])),
    difficulty: 1 + index * .064,
    spacing: .77 - index * .027,
  };
});

export const COSTS = { train: 48, specialize: 78, mastery: 108 };
