export const BOARD = { columns: 4, rows: 5, gate: 1 };
export const MOTION = { maxFrame: 0.04, slideSeconds: 0.14, exitSeconds: 0.46, dragThreshold: 0.24 };
export const SCORING = { slide: 20, chainSeconds: 2, chainLimit: 5, clear: 500, parBonus: 300, extraMove: 35 };
export const STORAGE_SLOT = 'paper-maze-klotski-v2';
export const PALETTE = {
  hero: ['#ffe1a0', '#eaa24d', '#a7472e', '#54272b', '#fff0bc'],
  square: ['#f6a183', '#d36965', '#833f55', '#482b49', '#ffd1a0'],
  wide: ['#f6ca83', '#d59a59', '#89513e', '#5b3640', '#ffe7a8'],
  tall: ['#afd4b8', '#74a997', '#3e6d72', '#23434f', '#e2efd1'],
};

export const REALMS = [
  { name: 'The Lantern Court', wells: ['#393a50', '#34364b'], frame: '#654653', glow: '#ffc37a' },
  { name: 'The Blooming Vale', wells: ['#4a3449', '#413144'], frame: '#774954', glow: '#f69c9f' },
  { name: 'The Moonlit Archive', wells: ['#333a56', '#2c3650'], frame: '#4f5076', glow: '#b7c3ff' },
  { name: 'The First Light', wells: ['#4c3a42', '#44333f'], frame: '#785244', glow: '#ffd191' },
];

// Equal letters form one rectangle. H is the two-by-two traveler, and dots are empty.
export const LEVELS = [
  { name: 'Lantern Gate', realm: 0, accent: '#f6bc78', par: 2,
    rows: ['aabb', 'cHHd', 'cHHd', '..e.', 'f...'] },
  { name: 'Willow Steps', realm: 0, accent: '#b7dbad', par: 8,
    rows: ['aHHb', 'aHHb', 'c.de', 'c..e', 'fg..'] },
  { name: 'Jade Courtyard', realm: 0, accent: '#a2d3b7', par: 15,
    rows: ['aHHb', 'aHHb', 'c..d', 'ceef', 'g..f'] },
  { name: 'Petal Bridge', realm: 1, accent: '#efa294', par: 17,
    rows: ['aabb', 'cHHd', 'cHHd', '.ee.', 'f..g'] },
  { name: 'Crane Pavilion', realm: 1, accent: '#f5c78c', par: 26,
    rows: ['aHHb', 'aHHb', '..cc', 'deef', 'd..f'] },
  { name: 'The Folded Pass', realm: 1, accent: '#f0a388', par: 28,
    rows: ['aaHH', 'bcHH', 'bcdd', 'eefg', 'h...'] },
  { name: 'Mirror Lake', realm: 2, accent: '#a8cddb', par: 54,
    rows: ['aHHb', 'aHHb', 'ccdd', 'e..f', 'eg.h'] },
  { name: 'Ember Grove', realm: 2, accent: '#edaa92', par: 60,
    rows: ['aHHb', 'aHHb', 'ccdd', 'ef..', 'ghij'] },
  { name: 'Moon Archive', realm: 2, accent: '#c4c2ef', par: 90,
    rows: ['aHHb', 'aHHb', 'cdde', 'cfge', 'h..i'] },
  { name: 'Palace of Dawn', realm: 3, accent: '#ffd793', par: 109,
    rows: ['aHHb', 'aHHb', 'ccdd', 'e..f', 'ghii'] },
];
