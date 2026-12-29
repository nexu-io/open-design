export const PALETTE = {
  ink: '#061513',
  jade: '#77ffe0',
  mint: '#b7ffe8',
  gold: '#f8cf83',
  ivory: '#fff3d2',
  damage: '#ff9389',
};

export const RULES = {
  baseQi: 22,
  baseTap: 9,
  idleQi: 3,
  maxCombo: 8,
  comboWindow: 0.85,
  strikeInterval: 0.66,
  enemyInterval: 1.08,
  maxFrame: 0.05,
};

export const REALMS = [
  'Qi Gathering', 'Foundation', 'Golden Core', 'Nascent Soul',
  'Spirit Severing', 'Void Crossing', 'Ascension',
];

export const RELICS = [
  'Reedblade', 'Jade Fang', 'Moonsteel', 'Ember Seal',
  'Storm Needle', 'Heaven’s Edge', 'Ninefold Lotus',
];

// Each trial sets the starting build, the guardian's rhythm and the victory reward.
export const STAGES = [
  { name: 'Lantern Gate', enemy: 'Jade Warden', story: 'The lanterns bow as you cross into the wilds.', hue: 152, form: 'mask', hp: 98, power: 18, pace: 1.02, rank: 0, forge: 0, reward: 30 },
  { name: 'Willow Ford', enemy: 'River Fox', story: 'An old fox demands a toll in moonlight.', hue: 184, form: 'fox', hp: 126, power: 22, pace: 0.91, rank: 0, forge: 0, reward: 36 },
  { name: 'Ash Pagoda', enemy: 'Cinder Monk', story: 'The bells still ring beneath the ash.', hue: 19, form: 'mask', hp: 171, power: 27, pace: 1.1, rank: 1, forge: 0, reward: 43 },
  { name: 'Mirror Marsh', enemy: 'Glass Serpent', story: 'The water remembers a face you have yet to wear.', hue: 278, form: 'serpent', hp: 218, power: 30, pace: 0.83, rank: 1, forge: 1, reward: 50 },
  { name: 'Thunder Stair', enemy: 'Storm Roc', story: 'Each step sounds like a wingbeat.', hue: 218, form: 'roc', hp: 262, power: 36, pace: 0.88, rank: 2, forge: 1, reward: 57 },
  { name: 'Crimson Court', enemy: 'Vermilion Regent', story: 'A throne of coals waits for its last challenger.', hue: 347, form: 'fox', hp: 315, power: 41, pace: 0.75, rank: 2, forge: 2, reward: 65 },
  { name: 'Hollow Moon', enemy: 'Moon Eater', story: 'A thin crescent is all that remains of the sky.', hue: 249, form: 'serpent', hp: 374, power: 47, pace: 0.86, rank: 3, forge: 2, reward: 73 },
  { name: 'Starless Sea', enemy: 'Abyss Roc', story: 'There are stars beneath the waves. Something stirs.', hue: 195, form: 'roc', hp: 442, power: 52, pace: 0.76, rank: 3, forge: 3, reward: 83 },
  { name: 'Heaven’s Rift', enemy: 'Rift Marshal', story: 'The sky opens like a blade drawn from its sheath.', hue: 312, form: 'mask', hp: 517, power: 58, pace: 0.73, rank: 4, forge: 4, reward: 94 },
  { name: 'Lotus Throne', enemy: 'The Empty Crown', story: 'One last shadow stands between you and dawn.', hue: 42, form: 'crown', hp: 620, power: 78, pace: 0.62, rank: 5, forge: 5, reward: 110 },
];

export const formatStage = (index) => String(index + 1).padStart(2, '0');
