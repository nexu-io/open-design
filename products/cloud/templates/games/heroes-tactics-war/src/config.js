export const BOARD = { cols: 9, rows: 6 };
export const COLORS = {
  ally: '#72ebdf', allyDark: '#227b7e', foe: '#ff9580', foeDark: '#7b3c4a',
  gold: '#f5ce87', ink: '#09151e', ward: '#b4a8fb',
};
export const TROOPS = {
  paladin: { name: 'Paladin', role: 'Vanguard', hp: 84, power: 24, range: 1, move: 2, skill: 'Radiant Guard', tip: 'Heal 20 and halve incoming damage this round.' },
  griffin: { name: 'Griffin', role: 'Flanker', hp: 65, power: 24, range: 1, move: 4, skill: 'Sky Dive', tip: 'Dive on a foe within 4 hexes and land beside it.' },
  mage: { name: 'Spellcaster', role: 'Arcanist', hp: 52, power: 22, range: 3, move: 2, skill: 'Starfall', tip: 'Blast a foe within 4 hexes and splash nearby foes.' },
  raider: { name: 'Ash Raider', hp: 44, power: 13, range: 1, move: 2 },
  hound: { name: 'Ember Hound', hp: 35, power: 12, range: 1, move: 3 },
  witch: { name: 'Ash Weaver', hp: 36, power: 13, range: 3, move: 2 },
  titan: { name: 'Obsidian Knight', hp: 66, power: 17, range: 1, move: 2 },
};
export const RETINUE = [['paladin', 1, 2], ['griffin', 2, 4], ['mage', 1, 4], ['paladin', 1, 0]];
export const MODES = { standard: 'Standard', veteran: 'Veteran' };
export const STAGES = [
  { name: 'The Briar Gate', region: 'Verdant March', ground: '#304947', note: 'Take the open center or send the griffin around the standing stones.', rocks: [[3,1],[5,4]], wards: [[4,2],[3,4]], foes: [['raider',6,2],['raider',7,3],['witch',7,1]] },
  { name: 'Sunken Causeway', region: 'Verdant March', ground: '#2d4651', note: 'The center ridge breaks the field into two lanes.', rocks: [[4,1],[4,2],[4,3]], wards: [[3,0],[4,4]], foes: [['raider',6,0],['hound',6,4],['witch',7,3]] },
  { name: 'Emberwatch', region: 'Cinder Reach', ground: '#59403d', note: 'Hold the ward while ember hounds close from both sides.', rocks: [[3,2],[5,1],[5,4]], wards: [[3,3],[6,2]], foes: [['hound',6,0],['hound',6,5],['raider',6,3],['witch',8,2]] },
  { name: 'The Ivory Span', region: 'Cinder Reach', ground: '#4a4b50', note: 'Draw the knight into the open before committing your flank.', rocks: [[3,1],[3,4],[5,1],[5,4]], wards: [[3,2],[5,3]], foes: [['titan',6,2],['hound',7,4],['witch',7,1],['raider',8,3]] },
  { name: 'Moonwell Ruins', region: 'Silverwood', ground: '#384358', note: 'Three wards reward a spread formation.', rocks: [[4,0],[4,3],[6,4]], wards: [[3,1],[4,2],[3,5]], foes: [['witch',7,0],['witch',7,4],['titan',6,2],['hound',6,5]] },
  { name: 'Thorn Labyrinth', region: 'Silverwood', ground: '#344639', note: 'The griffin can fly across obstacles to open a second front.', rocks: [[3,1],[3,2],[5,3],[5,4],[6,1]], wards: [[4,2],[4,4]], foes: [['titan',6,2],['raider',7,1],['raider',7,4],['witch',8,0],['hound',7,5]] },
  { name: 'Frostglass Hollow', region: 'Pale Highlands', ground: '#36525d', note: 'Threaten the weavers while the knights funnel through the center.', rocks: [[4,0],[4,1],[4,4],[4,5]], wards: [[3,2],[5,3]], foes: [['titan',6,2],['titan',6,3],['witch',8,1],['witch',8,4]] },
  { name: 'Sable Citadel', region: 'Pale Highlands', ground: '#49405a', note: 'Keep a reserve for the fast troops on the far flank.', rocks: [[3,0],[4,2],[4,3],[6,5]], wards: [[3,1],[4,4]], foes: [['hound',6,0],['hound',7,5],['raider',6,4],['titan',6,2],['witch',8,3]] },
  { name: 'Gate of Ash', region: 'Ashen Crown', ground: '#5b3c3e', note: 'Split the enemy line before their weavers settle into range.', rocks: [[3,1],[4,3],[5,0],[5,5]], wards: [[3,3],[5,2]], foes: [['titan',6,1],['titan',6,4],['witch',7,2],['witch',8,4],['hound',7,5]] },
  { name: 'The Hollow Crown', region: 'Ashen Crown', ground: '#513b55', note: 'Break the royal guard and reclaim the last stronghold.', rocks: [[3,0],[3,4],[4,2],[5,4],[6,0]], wards: [[3,3],[4,1],[5,2]], foes: [['titan',6,2],['titan',7,3],['witch',8,1],['witch',8,4],['hound',6,5],['raider',7,0]] },
];
export const UPGRADES = {
  arms: { name: 'Honed Steel', detail: '+5 damage for every troop.' },
  armor: { name: 'Runed Armor', detail: '+12 health for every troop.' },
  recruit: { name: 'Raise the Guard', detail: 'Add a second paladin to your legion.' },
};
