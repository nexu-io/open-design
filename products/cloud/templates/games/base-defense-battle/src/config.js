export const FIELD = { width: 390, height: 694, approach: 122, gate: 557, coreX: 195, coreY: 594 };
export const LANES = [102, 195, 288];

export const PADS = [
  { x: 51, y: 245, type: 'cannon' }, { x: 339, y: 245, type: 'cannon' },
  { x: 51, y: 365, type: 'rocket' }, { x: 339, y: 365, type: 'rocket' },
  { x: 51, y: 485, type: 'cannon' }, { x: 339, y: 485, type: 'cannon' },
  { x: 147, y: 443, type: 'rocket' }, { x: 243, y: 443, type: 'rocket' },
];

export const TURRETS = {
  cannon: { label: 'Repeater', cost: 55, color: '#88f8e4', damage: [16, 27, 42], range: 159, cadence: .32, splash: 0 },
  rocket: { label: 'Rocket pod', cost: 80, color: '#ffd083', damage: [39, 64, 94], range: 179, cadence: .94, splash: 53 },
};
export const UPGRADE_COST = [0, 65, 100];
export const CORE_HP = 100;
export const SUPPORT = {
  airstrike: { charges: 2, cooldown: 12, radius: 126, damage: 290 },
  emp: { charges: 2, cooldown: 9, duration: 4.2 },
};

export const ENEMIES = {
  scout:   { hp: 36, speed: 87, reward: 8,  breach: 7,  size: 11, color: '#e8a267' },
  armor:   { hp: 98, speed: 57, reward: 14, breach: 13, size: 16, color: '#e27554' },
  carrier: { hp: 160, speed: 44, reward: 22, breach: 20, size: 20, color: '#dc7489' },
  boss:    { hp: 660, speed: 34, reward: 95, breach: 48, size: 29, color: '#ff785c' },
};

export const PALETTE = {
  night: '#080e16', ink: '#111d26', road: '#283035', steel: '#4a5a60',
  trim: '#705b49', cyan: '#86ffe7', gold: '#ffc77d', red: '#ff8063',
};

// Wave groups are [enemy type, count, seconds between arrivals, repeating lane order].
export const LEVELS = [
  { name: 'Ember Gate', color: '#ffae75', credits: 175, threat: 1, waves: [
    [['scout', 7, .85, '021']], [['scout', 6, .55, '012'], ['armor', 4, .9, '201']],
    [['armor', 5, .78, '021'], ['boss', 1, 1, '1'], ['scout', 4, .5, '2020']],
  ] },
  { name: 'Glass Flats', color: '#8bdacd', credits: 190, threat: 1.08, waves: [
    [['scout', 11, .51, '0201']], [['armor', 6, .65, '201'], ['scout', 7, .32, '1012']],
    [['carrier', 3, 1, '020'], ['boss', 1, 1, '0'], ['scout', 7, .4, '212']],
  ] },
  { name: 'Iron Causeway', color: '#f6bd6c', credits: 200, threat: 1.19, waves: [
    [['armor', 8, .69, '1012']], [['scout', 9, .42, '2220'], ['carrier', 4, .77, '0012']],
    [['boss', 1, .7, '2'], ['armor', 8, .56, '021'], ['carrier', 3, .68, '101']],
  ] },
  { name: 'Dust Meridian', color: '#e6a28a', credits: 210, threat: 1.31, waves: [
    [['scout', 15, .34, '2010']], [['carrier', 6, .78, '210'], ['scout', 9, .29, '0201']],
    [['armor', 7, .52, '0021'], ['boss', 1, .8, '0'], ['carrier', 4, .66, '2120']],
  ] },
  { name: 'Black Quarry', color: '#c3a8f0', credits: 220, threat: 1.44, waves: [
    [['carrier', 5, .86, '102'], ['scout', 8, .35, '021']], [['armor', 11, .48, '2101'], ['carrier', 4, .59, '0220']],
    [['boss', 1, .7, '1'], ['carrier', 6, .57, '120'], ['scout', 10, .31, '0202']],
  ] },
  { name: 'Floodline', color: '#88bdf5', credits: 230, threat: 1.57, waves: [
    [['scout', 17, .31, '0002221']], [['carrier', 8, .62, '22001'], ['armor', 8, .44, '1012']],
    [['boss', 1, .85, '2'], ['scout', 10, .3, '0201'], ['boss', 1, .7, '0'], ['armor', 6, .44, '210']],
  ] },
  { name: 'Ash Crossing', color: '#ec9a76', credits: 245, threat: 1.72, waves: [
    [['armor', 13, .43, '01221']], [['scout', 15, .27, '02110'], ['carrier', 8, .55, '21002']],
    [['carrier', 4, .55, '0022'], ['boss', 1, .55, '0'], ['armor', 7, .39, '210'], ['boss', 1, .55, '1']],
  ] },
  { name: 'Signal Grave', color: '#e8a2bb', credits: 305, threat: 1.89, waves: [
    [['carrier', 6, .71, '21200'], ['armor', 6, .49, '021']], [['armor', 14, .36, '0211'], ['scout', 14, .24, '02021']],
    [['boss', 1, .6, '2'], ['carrier', 8, .56, '012'], ['boss', 1, .6, '0'], ['scout', 8, .3, '2021']],
  ] },
  { name: 'Last Rampart', color: '#b1d286', credits: 320, threat: 2.07, waves: [
    [['scout', 20, .25, '12021'], ['carrier', 6, .54, '021']], [['carrier', 10, .49, '21002'], ['armor', 11, .35, '1012']],
    [['boss', 1, .6, '0'], ['armor', 8, .35, '201'], ['boss', 1, .6, '2'], ['carrier', 7, .48, '201']],
  ] },
  { name: 'Red Horizon', color: '#ff826a', credits: 355, threat: 2.26, waves: [
    [['carrier', 9, .58, '01221'], ['scout', 12, .27, '20102']], [['boss', 1, .5, '1'], ['armor', 15, .33, '02021'], ['carrier', 8, .45, '201']],
    [['boss', 1, .55, '0'], ['carrier', 7, .46, '120'], ['boss', 1, .55, '2'], ['armor', 9, .32, '021'], ['boss', 1, .55, '1']],
  ] },
];

export function laneX(lane, y) {
  const spread = Math.min(1, Math.max(.47, .47 + y / 770));
  return FIELD.coreX + (LANES[lane] - FIELD.coreX) * spread;
}
