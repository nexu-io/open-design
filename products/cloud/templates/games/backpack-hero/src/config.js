export const VIEW = { width: 390, height: 693 };

export const RULES = {
  columns: 5, rows: 4, initialColumns: 4, initialRows: 3,
  maxTier: 4, refreshPrice: 3, startingCoins: 12, maxHp: 110,
  tierMultiplier: 2.12, betweenWaveHeal: 32,
  enemyHealthGrowth: 0.17, enemyDamageGrowth: 0.058,
  critChance: 0.12, critMultiplier: 1.75,
};

export const UI = {
  grid: { x: 80, y: 365, step: 46 },
  shop: { x: 17, y: 570, width: 112, height: 55, step: 122 },
  arena: { x: 12, y: 61, width: 366, height: 253, floor: 248, heroX: 99, enemyX: 279 },
};

export const PALETTE = {
  cream: '#fff0ce', gold: '#ffcd7f', dim: '#d0ae86', faint: '#a1866b',
  green: '#b8ee91', red: '#ff8f7c',
};

export const TIERS = [
  { name: 'Common', color: '#d6ab76' },
  { name: 'Uncommon', color: '#9dde81' },
  { name: 'Rare', color: '#7fceff' },
  { name: 'Legendary', color: '#ffb64f' },
];

export const ITEMS = {
  dagger: { name: 'Dagger', footprint: [[0, 0]], cost: 3, cooldown: 0.78, power: 7, action: 'slash' },
  sword: { name: 'Broadsword', footprint: [[0, 0], [0, 1]], cost: 4, cooldown: 1.28, power: 14, action: 'slash' },
  bow: { name: 'Longbow', footprint: [[0, 0], [1, 0]], cost: 4, cooldown: 1.68, power: 19, action: 'arrow' },
  wand: { name: 'Frost Wand', footprint: [[0, 0], [0, 1]], cost: 4, cooldown: 1.56, power: 15, action: 'frost' },
  shield: { name: 'Tower Shield', footprint: [[0, 0]], cost: 3, cooldown: 2.7, power: 10, action: 'guard' },
  potion: { name: 'Ruby Potion', footprint: [[0, 0]], cost: 3, cooldown: 3.1, power: 10, action: 'heal' },
  axe: { name: 'Great Axe', footprint: [[0, 0], [1, 0], [0, 1], [1, 1]], cost: 5, cooldown: 2.05, power: 32, action: 'slash' },
  tile: { name: 'Bag Tile', footprint: [[0, 0]], cost: 2 },
};

export const CLASSES = {
  knight: { name: 'Knight', description: '+20% melee, stronger shields', starter: 'sword', shop: 'bow', bonuses: { slash: 1.2, guard: 1.4 } },
  ranger: { name: 'Ranger', description: '+30% bow damage & more criticals', starter: 'bow', shop: 'potion', bonuses: { arrow: 1.3 }, bonusCrit: 0.1 },
  battlemage: { name: 'Battlemage', description: '+35% frost damage & longer chill', starter: 'wand', shop: 'shield', bonuses: { frost: 1.35 }, chill: 1.35 },
};

export const DIFFICULTIES = {
  standard: { name: 'Standard', health: 1, damage: 1 },
  veteran: { name: 'Veteran', health: 1.3, damage: 1.22 },
};

export const ENEMIES = {
  slime: { name: 'Moss Slime', hp: 28, power: 8, interval: 1.8, height: 58, attack: 'melee' },
  goblin: { name: 'Goblin Raider', hp: 43, power: 11, interval: 1.43, height: 94, attack: 'melee' },
  archer: { name: 'Bone Archer', hp: 43, power: 12, interval: 1.78, height: 98, attack: 'arrow' },
  orc: { name: 'Iron Orc', hp: 73, power: 17, interval: 1.97, height: 114, attack: 'melee', armor: 2 },
  golem: { name: 'Crystal Golem', hp: 107, power: 19, interval: 2.15, height: 121, attack: 'frost', armor: 3 },
  dragon: { name: 'Cinder Drake', hp: 166, power: 16, interval: 1.85, height: 124, attack: 'fire', boss: true },
  wyrm: { name: 'Ember Wyrm', art: 'dragon', tint: 'hue-rotate(27deg)', hp: 285, power: 20, interval: 1.64, height: 138, attack: 'fire', boss: true },
  elder: { name: 'Ashen Sovereign', art: 'dragon', tint: 'hue-rotate(-28deg) saturate(1.3)', hp: 458, power: 24, interval: 1.45, height: 148, attack: 'fire', boss: true },
};

export const WAVES = [
  ['slime', 'slime'], ['slime', 'goblin'], ['goblin', 'archer', 'slime'],
  ['archer', 'orc'], ['dragon'],
  ['goblin', 'archer', 'orc'], ['orc', 'golem'], ['archer', 'golem', 'archer'],
  ['golem', 'orc', 'golem'], ['orc', 'wyrm'],
  ['archer', 'golem', 'goblin'], ['orc', 'archer', 'golem', 'archer'],
  ['golem', 'orc', 'golem'], ['archer', 'golem', 'orc', 'golem'],
  ['golem', 'golem', 'elder'],
];
