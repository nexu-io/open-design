export const BOARD = { columns: 4, rows: 3, spacing: 1.12, gap: 0.76 };
export const RULES = { battleSeconds: 30, mergePoints: 120, victoryPoints: 700, comboSeconds: 2.4 };
export const PALETTE = { friendly: 0x88ffd0, hostile: 0xff906e, gold: 0xffcd74, soil: 0x313e33, stone: 0x53644b };

// Roster order defines the evolution ladder. Formation entries are one-based tiers; 0 means empty.
export const DINOS = [
  { name: 'Raptor', skin: 0x399873, belly: 0xd1dc86, crest: 0x137154, hp: 40, damage: 12, speed: 2.6, reach: 0.72, rate: 0.66, size: 0.88, look: 'raptor' },
  { name: 'Triceratops', skin: 0xefa246, belly: 0xffdc92, crest: 0xb24535, hp: 110, damage: 23, speed: 1.95, reach: 0.75, rate: 0.9, size: 1.03, look: 'horn' },
  { name: 'Stegosaurus', skin: 0x47a997, belly: 0xcce58c, crest: 0xff9a53, hp: 235, damage: 43, speed: 1.75, reach: 0.88, rate: 1.08, size: 1.13, look: 'plates' },
  { name: 'T. rex', skin: 0x85983d, belly: 0xe8c077, crest: 0xc46c3e, hp: 450, damage: 89, speed: 2.18, reach: 0.96, rate: 0.93, size: 1.27, look: 'rex' },
  { name: 'Ankylosaurus', skin: 0x667eb6, belly: 0xf0c499, crest: 0x334466, hp: 920, damage: 154, speed: 1.62, reach: 1.02, rate: 1.18, size: 1.39, look: 'armor' },
  { name: 'Ember Rex', skin: 0x9c4435, belly: 0xf8ae62, crest: 0xffc45f, hp: 1850, damage: 325, speed: 2.22, reach: 1.14, rate: 1.02, size: 1.52, look: 'ember' },
];

export const STAGES = [
  { name: 'Fern Valley', biome: 'The Wilds', allies: [1,1,1,1,0,1,1], foes: [0,1,1,0,0,2] },
  { name: 'Amber Crossing', biome: 'The Wilds', allies: [2,1,1,2,0,1,1], foes: [1,2,2,1,0,1,1] },
  { name: 'Spineback Ridge', biome: 'The Wilds', allies: [2,2,2,2,1,1,1,1], foes: [1,3,2,1,0,2,1] },
  { name: 'Rex Ravine', biome: 'The Highlands', allies: [3,2,2,3,1,1,2,2], foes: [2,3,3,2,0,2,2] },
  { name: 'Boulder Basin', biome: 'The Highlands', allies: [3,3,3,3,2,2,2,2], foes: [2,4,3,2,0,3,2] },
  { name: 'Obsidian Pass', biome: 'The Highlands', allies: [4,3,3,4,2,2,3,3], foes: [3,4,4,3,0,3,3] },
  { name: 'Ironwood Grotto', biome: 'The Badlands', allies: [4,4,4,4,3,3,3,3], foes: [3,5,4,3,0,4,3] },
  { name: 'Ashen Crater', biome: 'The Badlands', allies: [5,4,4,5,3,3,4,4], foes: [4,5,5,4,0,4,4] },
  { name: 'Ember Crown', biome: 'The Badlands', allies: [5,5,5,5,4,4,4,4], foes: [4,6,5,4,0,5,4] },
  { name: 'The Last Roar', biome: 'The Badlands', allies: [5,5,6,5,4,4,5,4,3,3], foes: [5,6,6,5,0,5,5,0,0,4,4] },
];

export const MODES = {
  expedition: { name: 'Expedition', enemyHealth: 1, enemyDamage: 1 },
  apex: { name: 'Apex Trial', enemyHealth: 1.12, enemyDamage: 1.13 },
};

export function cellPosition(index, side) {
  const { columns, spacing, gap } = BOARD;
  return {
    x: (index % columns - (columns - 1) / 2) * spacing,
    z: (gap + Math.floor(index / columns) * spacing) * (side === 'ally' ? 1 : -1),
  };
}
