export const FIELD = { width: 390, heroX: 103, enemyX: 280 };
export const RULES = {
  initialHealth: 124,
  attackDelay: .39,
  skillDelay: 5.4,
  comboWindow: 1.5,
  spawnDelay: .5,
  xpPerLevel: 4,
  maxFrame: .05,
};

export const MODES = [
  { name: 'Story', health: 1, damage: 1, gold: 1 },
  { name: 'Veteran', health: 1.24, damage: 1.35, gold: 1.4 },
];

export const MONSTERS = {
  wraith: { name: 'Veil Wraith', light: '#d5adff', mid: '#7957a4', dark: '#221936', eye: '#fac6ff' },
  beast: { name: 'Ash Hound', light: '#ffb37c', mid: '#a24b49', dark: '#321e30', eye: '#ffd691' },
  knight: { name: 'Hollow Knight', light: '#96e1dc', mid: '#457f89', dark: '#172b38', eye: '#a6fff2' },
};

export const STAGES = [
  { name: 'The Hollow Gate', boss: 'The Gatekeeper', order: ['wraith', 'wraith', 'beast'], hp: 35, force: 8, bossHp: 340, tell: .84, aura: '#ad77ec', weapon: 'Oathsteel', ending: 'The Gatekeeper’s seal breaks. The road to the crown is open.' },
  { name: 'Ashen Cloister', boss: 'Cinder Abbess', order: ['beast', 'wraith', 'beast'], hp: 51, force: 11, bossHp: 510, tell: .80, aura: '#f17f6c', weapon: 'Cinderbrand', ending: 'The last ember points toward the bone orchard.' },
  { name: 'The Bone Orchard', boss: 'The Marrow Duke', order: ['knight', 'wraith', 'knight', 'beast'], hp: 68, force: 14, bossHp: 730, tell: .76, aura: '#7bd6bc', weapon: 'Marrowfang', ending: 'The Duke’s roots release a stairway beneath the marsh.' },
  { name: 'Sunken Reliquary', boss: 'The Drowned Saint', order: ['wraith', 'knight', 'wraith', 'knight'], hp: 87, force: 17, bossHp: 950, tell: .73, aura: '#81b6f2', weapon: 'Tidecleaver', ending: 'The Saint’s bell falls silent and the furnace doors open.' },
  { name: 'Sable Furnace', boss: 'The Iron Maw', order: ['beast', 'knight', 'beast', 'beast'], hp: 108, force: 20, bossHp: 1220, tell: .70, aura: '#ffac68', weapon: 'Molten Edge', ending: 'The Iron Maw’s forge is cold. A passage opens in the glass.' },
  { name: 'The Mirror Crypt', boss: 'The Pale Twin', order: ['wraith', 'knight', 'beast', 'wraith', 'knight'], hp: 129, force: 23, bossHp: 1490, tell: .67, aura: '#d5a5ff', weapon: 'Glass Requiem', ending: 'The mirror shatters. A single path leads through the thorns.' },
  { name: 'Thorn Cathedral', boss: 'The Briar Lord', order: ['knight', 'beast', 'wraith', 'knight', 'beast'], hp: 152, force: 26, bossHp: 1780, tell: .64, aura: '#b4d883', weapon: 'Thornwake', ending: 'The cathedral’s thorns fall away from the crimson stair.' },
  { name: 'The Crimson Stair', boss: 'Scarlet Regent', order: ['beast', 'wraith', 'knight', 'beast', 'wraith'], hp: 176, force: 29, bossHp: 2090, tell: .61, aura: '#ff779d', weapon: 'Regent’s Bane', ending: 'The Regent’s banner falls. The bastion stands unguarded.' },
  { name: 'Eclipse Bastion', boss: 'The Last Sentinel', order: ['knight', 'wraith', 'beast', 'knight', 'wraith', 'knight'], hp: 202, force: 33, bossHp: 2430, tell: .58, aura: '#94adff', weapon: 'Eclipse’ End', ending: 'The Sentinel kneels and the Black Throne is revealed.' },
  { name: 'The Black Throne', boss: 'The Demon King', order: ['wraith', 'beast', 'knight', 'wraith', 'beast', 'knight'], hp: 230, force: 37, bossHp: 2800, tell: .55, aura: '#ef82ff', weapon: 'Crownslayer', ending: 'The crown breaks. Dawn reaches the dungeon gate.' },
];

export const UPGRADES = {
  power: { label: 'Might', base: 24, step: 16 },
  guard: { label: 'Vitality', base: 22, step: 15 },
  forge: { label: 'Forge', base: 32, step: 20 },
};
