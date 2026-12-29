export const WIDTH = 450;
export const HEIGHT = 800;
export const FIELD = { left: 71, right: 379, top: 146, bottom: 671 };
export const HERO = { hp: 100, radius: 11, speed: 174, damage: 19, cadence: 0.4, arrowSpeed: 540 };
export const COLORS = {
  gold: '#ffd276', ivory: '#fff4d6', jade: '#72e5b0', red: '#ff765c', violet: '#dc96ff',
  ink: '#1c2119', sand: '#af8452', moss: '#52624b', stone: '#706c57',
};
export const FOES = {
  slime: { hp: 40, radius: 14, speed: 43, score: 90, color: '#a3e77a', damage: 8 },
  mage: { hp: 48, radius: 13, speed: 35, score: 150, color: COLORS.violet, damage: 10 },
  knight: { hp: 77, radius: 16, speed: 54, score: 210, color: COLORS.red, damage: 13 },
  boss: { hp: 330, radius: 29, speed: 28, score: 700, color: COLORS.gold, damage: 15 },
};
export const MODES = {
  pilgrimage: { label: 'Pilgrimage', health: 1, damage: 1, velocity: 1, heal: 24 },
  storm: { label: 'Sunstorm', health: 1.24, damage: 1.25, velocity: 1.19, heal: 17 },
};
export const CHAPTERS = [
  { label: 'Gate', room: 1 },
  { label: 'Crypt', room: 4 },
  { label: 'Sanctum', room: 7 },
];
export const SKILLS = {
  multishot: { name: 'Multishot', description: 'Add a forward arrow to each volley.', glyph: 'multishot', max: 3 },
  diagonal: { name: 'Diagonal Arrows', description: 'Add a pair of wide-angle arrows.', glyph: 'diagonal', max: 2 },
  ricochet: { name: 'Ricochet', description: 'Arrows bounce to one more foe.', glyph: 'ricochet', max: 3 },
  piercing: { name: 'Piercing', description: 'Arrows pass through one more foe.', glyph: 'piercing', max: 3 },
  blaze: { name: 'Blaze Arrows', description: 'Hits ignite foes. Stacks raise burn damage.', glyph: 'blaze', max: 3 },
  haste: { name: 'Attack Speed', description: 'Release volleys 22% faster per rank.', glyph: 'haste', max: 4 },
};

// Each tuple sets a foe's type and spawn or a wall's x, y, width and depth.
export const ROOMS = [
  { name: 'Sunlit Gate', foes: [['slime', 139, 294], ['slime', 225, 210], ['slime', 309, 293]], walls: [] },
  { name: 'The Overgrowth', foes: [['slime', 116, 440], ['slime', 332, 438], ['mage', 225, 226], ['slime', 225, 323]], walls: [[98, 350, 59, 24], [293, 350, 59, 24]] },
  { name: 'Hall of Vines', foes: [['mage', 119, 232], ['knight', 225, 266], ['mage', 333, 232], ['slime', 130, 510], ['slime', 320, 510]], walls: [[187, 371, 76, 26]] },
  { name: 'Lantern Crypt', foes: [['mage', 119, 252], ['mage', 331, 252], ['knight', 224, 337], ['slime', 122, 524], ['slime', 328, 524]], walls: [[148, 379, 30, 62], [272, 379, 30, 62]] },
  { name: 'The Bronze Sentinel', boss: 'Bronze Sentinel', foes: [['boss', 225, 232], ['slime', 117, 327], ['slime', 333, 327]], walls: [[91, 421, 66, 25], [293, 421, 66, 25]] },
  { name: 'Ossuary Steps', foes: [['mage', 125, 216], ['mage', 325, 216], ['mage', 225, 326], ['knight', 125, 476], ['knight', 325, 476]], walls: [[187, 259, 76, 24], [188, 465, 74, 24]] },
  { name: 'The Ember Court', foes: [['knight', 115, 259], ['mage', 225, 206], ['knight', 335, 259], ['slime', 101, 476], ['slime', 349, 476], ['mage', 225, 420]], walls: [[142, 328, 32, 59], [276, 328, 32, 59]] },
  { name: 'The Twin Seals', foes: [['mage', 107, 226], ['knight', 175, 297], ['knight', 275, 297], ['mage', 343, 226], ['slime', 105, 530], ['slime', 345, 530]], walls: [[91, 357, 89, 23], [270, 357, 89, 23], [194, 440, 62, 25]] },
  { name: 'Crown Antechamber', foes: [['knight', 122, 258], ['mage', 225, 210], ['knight', 328, 258], ['mage', 117, 473], ['knight', 224, 400], ['mage', 333, 473]], walls: [[145, 337, 37, 62], [268, 337, 37, 62], [198, 511, 54, 26]] },
  { name: 'Vault of the Gilded Sun', boss: 'The Gilded Colossus', foes: [['boss', 225, 245], ['mage', 113, 339], ['mage', 337, 339], ['knight', 225, 444]], walls: [[98, 465, 58, 25], [294, 465, 58, 25]] },
];
