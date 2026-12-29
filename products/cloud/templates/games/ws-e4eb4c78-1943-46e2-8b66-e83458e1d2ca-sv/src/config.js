export const WORLD = { width: 440, edge: 33, gravity: 910, jump: 325, roundSeconds: 60, maxStep: 1 / 30 };
export const ATTACKS = {
  light: { startup: .09, active: .09, recovery: .17, damage: 9, reach: 69, stun: .23, push: 16 },
  heavy: { startup: .24, active: .11, recovery: .32, damage: 19, reach: 79, stun: .40, push: 29 },
};

export const CRITTERS = [
  { name: 'Fox', kind: 'fox', base: '#f48745', shade: '#943344', cream: '#ffdfae', accent: '#ffab56', speed: 1.06, power: 1 },
  { name: 'Panda', kind: 'panda', base: '#fff0d4', shade: '#a69eae', cream: '#fff9e7', accent: '#b1c1f1', speed: .92, power: 1.13 },
  { name: 'Frog', kind: 'frog', base: '#8dd279', shade: '#387b68', cream: '#e5f39e', accent: '#a7f394', speed: 1.12, power: .93 },
  { name: 'Bunny', kind: 'bunny', base: '#d6acf7', shade: '#785693', cream: '#ffe5fa', accent: '#e3adff', speed: 1.16, power: .89 },
  { name: 'Otter', kind: 'otter', base: '#c69067', shade: '#704553', cream: '#ffdbac', accent: '#ffd483', speed: 1, power: 1.06 },
];
// Add a local image property to any critter to replace its default illustration.

export const STAGES = [
  { name: 'Ember Gate',       glow: '#ffc279', sky: '#422546', floor: '#332237', reaction: .49, guard: .07, heavy: .16, leap: .05, retreat: .02, speed: .78, power: .66, health: 72 },
  { name: 'Clover Court',     glow: '#bcf496', sky: '#26444a', floor: '#244140', reaction: .43, guard: .12, heavy: .20, leap: .20, retreat: .05, speed: .83, power: .72, health: 78 },
  { name: 'Peach Pagoda',     glow: '#ffab9a', sky: '#552c4b', floor: '#432739', reaction: .38, guard: .18, heavy: .32, leap: .09, retreat: .11, speed: .87, power: .79, health: 84 },
  { name: 'Thunder Steps',    glow: '#a3d8ff', sky: '#233758', floor: '#26304b', reaction: .35, guard: .23, heavy: .43, leap: .16, retreat: .08, speed: .92, power: .86, health: 90 },
  { name: 'Sugarstone Keep',  glow: '#ffa5db', sky: '#502951', floor: '#492a46', reaction: .31, guard: .34, heavy: .32, leap: .11, retreat: .17, speed: .95, power: .91, health: 94 },
  { name: 'Jade Causeway',    glow: '#89f3ca', sky: '#23474a', floor: '#243d3c', reaction: .28, guard: .25, heavy: .36, leap: .34, retreat: .13, speed: 1, power: .97, health: 98 },
  { name: 'Crimson Gallery',  glow: '#ff8b80', sky: '#571f38', floor: '#462632', reaction: .26, guard: .30, heavy: .51, leap: .19, retreat: .14, speed: 1.04, power: 1.02, health: 102 },
  { name: 'Moonbell Terrace', glow: '#e9c2ff', sky: '#363055', floor: '#322a4c', reaction: .23, guard: .40, heavy: .33, leap: .29, retreat: .21, speed: 1.08, power: 1.08, health: 106 },
  { name: 'Sunfire Ring',     glow: '#ffe17a', sky: '#542d35', floor: '#4a302f', reaction: .20, guard: .36, heavy: .57, leap: .27, retreat: .16, speed: 1.13, power: 1.14, health: 110 },
  { name: 'Crown Pinnacle',   glow: '#ffd991', sky: '#3f295a', floor: '#36294b', reaction: .17, guard: .48, heavy: .47, leap: .34, retreat: .24, speed: 1.19, power: 1.20, health: 118 },
];
