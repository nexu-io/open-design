export const WIDTH = 396;
export const HEIGHT = 704;
export const GATE = 412;
export const COLS = 4;
export const ROWS = 3;
export const MAX_RANK = 5;
export const COST = 24;
export const PULSE_TIME = 16;
export const POINTS = [65, 153, 241, 329];
export const ROW_Y = [468, 526, 584];

export const COLORS = {
  gold: '#ffc279', light: '#fff4d9', ember: '#ff784b', frost: '#71e5ef',
  plum: '#d798ff', mint: '#95e4b1', ink: '#13141e',
};

export const DEFENDERS = {
  bolt: { name: 'Ballista', color: COLORS.gold, dark: '#713e3a', damage: 17, interval: 0.60, reach: 278 },
  frost: { name: 'Frost Spire', color: COLORS.frost, dark: '#275275', damage: 12, interval: 0.76, reach: 268 },
  mortar: { name: 'Ember Mortar', color: COLORS.ember, dark: '#7c323c', damage: 22, interval: 1.04, reach: 290 },
};

export const ENEMIES = {
  scout: { hp: 38, speed: 44, damage: 1, loot: 5, color: '#ffc085' },
  runner: { hp: 29, speed: 68, damage: 1, loot: 5, color: '#f6de83' },
  guard: { hp: 90, speed: 35, damage: 2, loot: 8, color: '#ddafff', armor: 0.16 },
  brute: { hp: 155, speed: 30, damage: 3, loot: 12, color: '#f48e82' },
  ram: { hp: 390, speed: 29, damage: 3, loot: 38, color: '#ffae76', boss: true },
  warden: { hp: 480, speed: 26, damage: 4, loot: 46, color: '#d8a1ff', boss: true, armor: 0.20 },
  titan: { hp: 580, speed: 36, damage: 5, loot: 60, color: '#ff7366', boss: true },
};

// Each group is [enemy type, count, lane order, seconds between spawns].
export const STAGES = [
  { name: 'Ember Gate', accent: '#ffb36e', waves: [
    [['scout', 7, '1012', .75]],
    [['runner', 7, '0201', .56], ['guard', 3, '102', .88]],
    [['scout', 4, '021', .50], ['ram', 1, '1', .8], ['runner', 5, '20', .52]],
  ] },
  { name: 'Copper Crossing', accent: '#f5a77c', waves: [
    [['runner', 9, '201', .59]],
    [['guard', 5, '021', .76], ['runner', 7, '02', .43]],
    [['ram', 1, '2', .7], ['scout', 7, '01', .48], ['brute', 2, '20', .85]],
  ] },
  { name: 'Frostglass Pass', accent: '#89dfff', waves: [
    [['guard', 6, '021', .72], ['scout', 5, '10', .48]],
    [['brute', 3, '210', .72], ['runner', 12, '201', .40]],
    [['warden', 1, '0', .68], ['guard', 7, '12', .54]],
  ] },
  { name: 'Gilded Ruins', accent: '#ffce7e', waves: [
    [['scout', 10, '102', .46], ['guard', 6, '021', .58]],
    [['runner', 12, '0201', .35], ['brute', 4, '120', .56]],
    [['ram', 1, '0', .72], ['warden', 1, '2', .72], ['guard', 6, '012', .51]],
  ] },
  { name: 'Cinder Narrows', accent: '#ff967c', waves: [
    [['runner', 12, '1012', .42], ['guard', 5, '20', .56]],
    [['brute', 6, '102', .65], ['scout', 9, '210', .44]],
    [['titan', 1, '1', .7], ['runner', 12, '02', .34], ['brute', 3, '012', .68]],
  ] },
  { name: 'Violet Bastion', accent: '#d598ff', waves: [
    [['guard', 11, '012', .48], ['runner', 9, '201', .39]],
    [['warden', 1, '1', .65], ['brute', 6, '012', .56], ['runner', 8, '02', .37]],
    [['warden', 2, '02', .65], ['guard', 9, '102', .37]],
  ] },
  { name: 'Ashen Causeway', accent: '#f69d86', waves: [
    [['brute', 8, '210', .57], ['runner', 12, '102', .33]],
    [['ram', 2, '02', .69], ['guard', 8, '012', .42]],
    [['titan', 1, '2', .62], ['warden', 1, '0', .62], ['brute', 8, '102', .44]],
  ] },
  { name: 'Stormvault', accent: '#90c6ff', waves: [
    [['runner', 16, '201', .32], ['guard', 9, '012', .41]],
    [['ram', 2, '20', .61], ['brute', 10, '120', .43]],
    [['warden', 2, '02', .57], ['titan', 1, '1', .59], ['runner', 14, '021', .28]],
  ] },
  { name: 'Obsidian Crown', accent: '#f3a6e8', waves: [
    [['guard', 13, '021', .37], ['brute', 8, '102', .43]],
    [['warden', 2, '10', .57], ['runner', 16, '201', .28]],
    [['titan', 2, '20', .57], ['ram', 1, '1', .57], ['brute', 12, '021', .37]],
  ] },
  { name: 'The Last Siege', accent: '#ffc080', waves: [
    [['brute', 12, '012', .41], ['runner', 16, '210', .28]],
    [['titan', 1, '0', .56], ['warden', 2, '21', .53], ['guard', 15, '012', .30]],
    [['titan', 3, '102', .56], ['brute', 12, '021', .34], ['runner', 12, '201', .27]],
  ] },
];

export const MODES = {
  campaign: { name: 'Campaign', health: 1, speed: 1, integrity: 16 },
  veteran: { name: 'Veteran', health: 1.24, speed: 1.10, integrity: 12 },
};

export function cellPoint(index) {
  return { x: POINTS[index % COLS], y: ROW_Y[Math.floor(index / COLS)] };
}

export function laneX(lane, y) {
  const t = Math.max(0, Math.min(1, (y - 103) / (GATE - 103)));
  return 198 + (lane - 1) * (49 + Math.sin(t * Math.PI * .71) * 75)
    + Math.sin(t * Math.PI * 2 + lane * 1.55) * 12 * Math.sin(t * Math.PI);
}
