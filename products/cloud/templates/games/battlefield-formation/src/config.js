export const VIEW = { width: 420, height: 746 };
export const GRID = { cols: 5, rows: 6, divide: 3, x: 45, y: 208, cellX: 66, cellY: 51 };
export const RULES = {
  maxRank: 3, battleLimit: 32, rankPower: 2.08, rankSpeed: 0.10,
  counterBonus: 1.32, mergeScore: 100, defeatScore: 120, winScore: 500,
};

export const PALETTE = {
  ink: '#0b1118', ivory: '#fff4da', gold: '#f3c982', bronze: '#8e6037',
  ally: { light: '#b0f5fd', main: '#438fb7', dark: '#183e65', glow: '#6adcf3' },
  enemy: { light: '#ffd2a2', main: '#c75248', dark: '#63232c', glow: '#ff8c6d' },
};

export const TROOPS = {
  guard: { name: 'Guard', hp: 118, attack: 20, interval: 0.96, speed: 51, range: 31, counters: 'lancer' },
  lancer: { name: 'Lancer', hp: 87, attack: 29, interval: 1.04, speed: 69, range: 38, counters: 'archer' },
  archer: { name: 'Archer', hp: 65, attack: 22, interval: 1.15, speed: 47, range: 120, counters: 'guard' },
};

// Rosters use top-to-bottom rows. Uppercase marks rank II, followed by 3 for rank III.
const roster = (...rows) => rows.flatMap((row, y) => row.split(' ').flatMap((mark, col) => {
  if (mark === '.') return [];
  return [{
    kind: { g: 'guard', l: 'lancer', a: 'archer' }[mark[0].toLowerCase()],
    rank: mark.endsWith('3') ? 3 : mark[0] === mark[0].toUpperCase() ? 2 : 1,
    col, row: y,
  }];
}));

export const STAGES = [
  { name: 'The Outer Gate', brief: 'Drag one Guard onto the other to merge. Keep your Archer behind it.',
    ally: roster('. . . . .', '. g . g .', '. . a . .'), enemy: roster('. . . . .', '. a . . .', '. . l . .') },
  { name: 'Ashwood Pass', brief: 'Advance your Lancers on the same side as their Archers.',
    ally: roster('. . . . .', 'g . . g .', '. l . l a'), enemy: roster('a . . . a', '. . . . .', '. g . g .') },
  { name: 'The Iron Line', brief: 'Merge your Archers to bring down the veteran Guard.',
    ally: roster('. . . . .', '. g . l .', 'a . . . a'), enemy: roster('. . a . .', '. . . . .', '. l G l .') },
  { name: 'Redwater Ford', brief: 'Reinforce a wing with a veteran Guard to intercept the Lancers.',
    ally: roster('. . . . .', 'g . g . g', '. a . a l'), enemy: roster('. . A . .', '. . . . .', 'L . g . l') },
  { name: 'The High Road', brief: 'Send a strong Lancer up the exposed flank.',
    ally: roster('. . . . .', '. G . l .', 'a . L . a'), enemy: roster('A . . a a', '. . . . .', '. G . l .') },
  { name: 'Crownfall Keep', brief: 'Keep a Guard close to the Archers to stop the wing charge.',
    ally: roster('. . . . .', '. G g G .', 'a a . a l'), enemy: roster('. a . A .', '. . G . .', 'L . . . L') },
  { name: 'The Gilded Host', brief: 'Two rank II troops of the same class can merge into rank III.',
    ally: roster('. . . . .', 'G . G . l', 'a . A . l'), enemy: roster('. A . . a', '. . g . .', 'l . G3 . l') },
  { name: 'Siege of Vesper', brief: 'Use Guards to screen your Lancers as they close on the back line.',
    ally: roster('. . . . .', 'G . L . G', 'A l . a L'), enemy: roster('A . A3 . a', '. . . . .', '. L G L .') },
  { name: 'The Emperor’s Guard', brief: 'Move your Archers to meet the strongest Guard early.',
    ally: roster('. . . . .', 'g G . G l', 'A l A a L'), enemy: roster('A . . . A', '. L . L .', 'G3 . G . G') },
  { name: 'The Last Standard', brief: 'Watch both flanks. Merge where it helps and keep the center covered.',
    ally: roster('. . . . .', 'G G . G l', 'A L A a L'), enemy: roster('A . a . A3', '. L . . L', 'G . G3 . G') },
];

export function cellCenter(col, row) {
  return { x: GRID.x + (col + 0.5) * GRID.cellX, y: GRID.y + (row + 0.5) * GRID.cellY };
}
