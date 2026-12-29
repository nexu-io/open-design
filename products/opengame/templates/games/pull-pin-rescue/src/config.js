export const VIEW = { width: 390, height: 720, columns: [89, 195, 301], shelves: [284, 389, 494], basin: 596 };
export const TIMING = { pull: .18, fall: .35, frameLimit: .05 };
export const PALETTE = {
  ink: '#101c2b',
  chamber: '#142638',
  stone: '#344959',
  stoneLight: '#647583',
  gold: '#ffc969',
  paleGold: '#fff0b7',
  copper: '#98501f',
  water: '#58e0f4',
  fire: '#ff8352',
  monster: '#bc91ff',
  trap: '#8cddb8',
  hero: '#61efc9',
  treasure: '#ffd47b',
};

export const PIECES = {
  W: { name: 'Water', color: 'water' },
  F: { name: 'Fire', color: 'fire', danger: true },
  M: { name: 'Monster', color: 'monster', danger: true },
  T: { name: 'Snare', color: 'trap', danger: true },
  H: { name: 'Heroine', color: 'hero' },
  G: { name: 'Treasure', color: 'treasure' },
};

export const REACTIONS = [
  { pair: 'WF', name: 'FIRE OUT', sound: 'steam', color: 'water', points: 120 },
  { pair: 'FM', name: 'MONSTER CLEARED', sound: 'flare', color: 'fire', points: 180 },
  { pair: 'TM', name: 'MONSTER CAUGHT', sound: 'snap', color: 'trap', points: 180 },
];

// Each character holds one piece above a gold pin. Dots are open shaft segments.
export const LEVELS = [
  { name: 'First Spark', guide: 'Drop water onto the fire.', rows: ['W..', 'F..', '.HG'] },
  { name: 'Crosscurrent', guide: 'Use the lower chamber to bring water and fire together.', rows: ['..W', 'G..', 'F.H'] },
  { name: 'Ember Beast', guide: 'Fire can drive away a monster.', rows: ['F..', '.GM', '.H.'] },
  { name: 'The Snare', guide: 'Bring the snare and the monster together.', rows: ['..T', '.G.', 'MH.'] },
  { name: 'Double Lock', guide: 'Clear both dangers before opening a path for her.', rows: ['W.T', 'F.M', '.HG'] },
  { name: 'Kindling', guide: 'Save one fire for the monster.', rows: ['.GH', 'WFM', 'F..'] },
  { name: 'Two Caches', guide: 'Both treasures have to reach the exit.', rows: ['GW.', 'TFG', 'M.H'] },
  { name: 'Bait & Switch', guide: 'A snare needs a monster. Keep that match available.', rows: ['HGW', 'MFM', 'F.T'] },
  { name: 'Twin Furnaces', guide: 'Use the snare on the monster and save both water drops for the fires.', rows: ['GFG', 'FMT', 'HWW'] },
  { name: 'The Gilded Vault', guide: 'Use every reaction to clear the last vault.', rows: ['MGF', 'TMH', 'FWG'] },
];
