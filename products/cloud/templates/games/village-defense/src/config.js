export const FIELD = { width: 432, height: 768, spawnY: 192, gateY: 591, heroY: 642, lanes: [135, 216, 297] };

export const RULES = {
  maxHealth: 100, moveSpeed: 320, arrowSpeed: 610, damage: 19,
  fireInterval: 0.51, towerInterval: 0.94, towerDamage: 7,
  skillDamage: 38, skillCooldown: 11, aimGrace: 0.85,
  waveDelay: 1.1, comboWindow: 2.5,
};

export const PALETTE = {
  cream: '#fff6d1', gold: '#ffcc65', teal: '#7cf3d0', coral: '#ff9b70',
  ink: '#163927', shadow: '#142d28', trail: '#fff1af',
};

export const ENEMIES = {
  s: { name: 'Mossling', hp: 28, speed: 35, breach: 10, score: 80, radius: 13, colors: ['#b5ed66', '#509e57', '#244c40'] },
  r: { name: 'Briar Runner', hp: 22, speed: 64, breach: 12, score: 110, radius: 11, colors: ['#ffd77a', '#de7752', '#713a44'] },
  g: { name: 'Stoneback', hp: 78, speed: 25, breach: 23, score: 210, radius: 19, colors: ['#b9c4ff', '#687aa9', '#39415f'] },
  w: { name: 'Wisp', hp: 38, speed: 48, breach: 15, score: 145, radius: 13, colors: ['#ffd2fc', '#ad72de', '#563985'] },
  b: { name: 'Thorn King', hp: 255, speed: 20, breach: 46, score: 660, radius: 29, colors: ['#ffcf83', '#a861b1', '#4f2c5f'] },
};

// Each wave lists enemy types in spawn order. The formation loops through lane indices.
export const STAGES = [
  { name: 'Meadow Gate', pace: 0.80, power: 1, formation: [1, 0, 2, 1], waves: ['ssssss', 'ssrssrss', 'ssrsgssrs'], tint: '#258356' },
  { name: 'Briar Crossing', pace: 0.73, power: 1.03, formation: [0, 0, 2, 2, 1], waves: ['srsrsrs', 'rrssrrss', 'rsgsrgsrr'], tint: '#408748' },
  { name: 'Stonebrook', pace: 0.70, power: 1.07, formation: [1, 2, 0, 1], waves: ['sgssgsrs', 'ggrssrgs', 'gsrggsrsrg'], tint: '#347879' },
  { name: 'Lantern Woods', pace: 0.66, power: 1.11, formation: [2, 1, 0, 2, 0], waves: ['wswssrsw', 'wrwgswwrs', 'grwwsgwrww'], tint: '#506d93' },
  { name: 'Amber Ridge', pace: 0.60, power: 1.16, formation: [0, 2, 1, 1, 2], waves: ['rrgswrrss', 'gwrgsrrwrg', 'rgrwgrrgrw', 'sgwbrgrws'], tint: '#a08145' },
  { name: 'Moonfen', pace: 0.58, power: 1.22, formation: [0, 1, 2, 2, 1, 0], waves: ['wwrswwgwr', 'rwwwgrwrwg', 'gwgrwgrwwrg', 'wwbgrgwrrg'], tint: '#5e68a8' },
  { name: 'Frostmill', pace: 0.54, power: 1.27, formation: [2, 2, 0, 1, 0], waves: ['ggsrgwrggs', 'rwggwgrrgg', 'ggwrggwrggw', 'grbggwgrgwg'], tint: '#468898' },
  { name: 'Ember Orchard', pace: 0.50, power: 1.33, formation: [0, 2, 0, 2, 1], waves: ['rrwrrgrwrwg', 'rgrwrrwgrrwg', 'wgrwwrggwwgr', 'rrbwwgrgrwgr'], tint: '#ac674b' },
  { name: 'Hollow Crown', pace: 0.47, power: 1.39, formation: [1, 0, 2, 0, 1, 2], waves: ['gwrrgwwrgwrg', 'bwrgrwrrggww', 'grwgggrwgrwg', 'gwbrgrbwggrw'], tint: '#735593' },
  { name: 'Last Light', pace: 0.44, power: 1.47, formation: [2, 0, 1, 2, 1, 0], waves: ['gwrwggrrwwrgg', 'gwrbrrwgwgrwg', 'brgwrwwrggwrgb', 'wgbrrggbrwgrwg'], tint: '#a15d70' },
];

export const GEAR = [
  { name: 'Hawthorn Bow', description: 'Arrows hit 35% harder.', color: '#f7be61', damage: 1.35 },
  { name: 'Swiftstring', description: 'Fire 26% more often.', color: '#89e3b5', rate: 1.26 },
  { name: 'Sunstone', description: 'Dawnburst hits 50% harder.', color: '#efb0f3', skill: 1.5 },
];

export const UPGRADES = [
  { id: 'towers', name: 'Twin Watch', description: 'Both towers fire faster and hit harder.', glyph: 'tower', color: '#b1def0' },
  { id: 'volley', name: 'Splitshot', description: 'Each volley hits a second monster when available.', glyph: 'arrow', color: '#f8cb78' },
  { id: 'repair', name: 'Greenmend', description: 'Restore 35 village integrity and raise capacity by 10.', glyph: 'cross', color: '#9be6ad' },
  { id: 'damage', name: 'Briar Tips', description: 'Hero arrows deal 45% more base damage.', glyph: 'arrow', color: '#f8cb78' },
  { id: 'dawn', name: 'Bright Ember', description: 'Dawnburst hits harder and recharges faster.', glyph: 'burst', color: '#efb0f3' },
  { id: 'haste', name: 'Windstring', description: 'Hero volleys fire 30% more often per rank.', glyph: 'burst', color: '#a0ebd8' },
];
