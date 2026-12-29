export const modes = {
  story: { health: 1, damage: 1, score: 1 },
  veteran: { health: 1.22, damage: 1.27, score: 1.5 },
};

export const rules = {
  vitality: 140,
  strike: 9,
  strikeInterval: 0.34,
  allyAttack: 1.04,
  chargeRate: 13,
  upgradeLimit: 4,
};

export const heroes = [
  { id: 'lark', name: 'Lark', role: 'Knight', skill: 'Dawnblade', icon: '✦', color: '#ffd586', charge: 40 },
  { id: 'vesper', name: 'Vesper', role: 'Mage', skill: 'Starfall', icon: '✧', color: '#d0a6ff', charge: 24 },
  { id: 'mira', name: 'Mira', role: 'Warden', skill: 'Verdant Aegis', icon: '❖', color: '#8ce4cb', charge: 43 },
];

export const levels = [
  { name: 'Lantern Gate', foe: 'Briar Sentinel', kind: 'briar', story: 'The old gate opens only for those who carry a living flame.', hp: 196, damage: 10, cadence: 3.6, reward: 32, tint: '#59a987' },
  { name: 'Silverwood', foe: 'Moonfang', kind: 'fang', story: 'Something has followed the party since the last lantern.', hp: 241, damage: 13, cadence: 3.3, reward: 37, tint: '#7ca4cc' },
  { name: 'The Glass Bridge', foe: 'Prism Warden', kind: 'prism', story: 'Each footstep rings out across the frozen chasm.', hp: 293, damage: 15, cadence: 3.5, reward: 42, tint: '#a897e6' },
  { name: 'Ember Chapel', foe: 'Ashbound Knight', kind: 'knight', story: 'A knight still guards the embers of a broken oath.', hp: 346, damage: 17, cadence: 3.2, reward: 47, tint: '#ee865e' },
  { name: 'Drowned Cloister', foe: 'Tide Revenant', kind: 'prism', story: 'A bell tolls beneath the water. Mira leads the way.', hp: 500, damage: 19, cadence: 3.0, reward: 51, tint: '#5dc4c6' },
  { name: 'Hollow Crown', foe: 'Thorn Regent', kind: 'briar', story: 'The empty throne has found a ruler of its own.', hp: 446, damage: 21, cadence: 3.0, reward: 57, tint: '#adb16b' },
  { name: 'Witchlight Pass', foe: 'The Pale Hunt', kind: 'fang', story: 'Vesper calls down a star to mark the road through the mist.', hp: 500, damage: 23, cadence: 2.8, reward: 62, tint: '#c57cd4' },
  { name: 'Sunken Spire', foe: 'Obsidian Vow', kind: 'knight', story: 'Lark recognizes the crest on the nameless champion.', hp: 551, damage: 25, cadence: 2.8, reward: 67, tint: '#f19a7b' },
  { name: 'The Astral Stair', foe: 'Nightglass Oracle', kind: 'prism', story: 'The last stair turns beneath a sky without a dawn.', hp: 610, damage: 27, cadence: 2.65, reward: 73, tint: '#a79af0' },
  { name: 'Dawn Citadel', foe: 'The Hollow Sun', kind: 'sovereign', story: 'The party raises its lantern against the shadow over the world.', hp: 690, damage: 29, cadence: 2.55, reward: 90, tint: '#f6ad6e' },
];
