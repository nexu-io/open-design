export const RULES = {
  dragThreshold: 9,
  slideTime: 0.18,
  matchTime: 0.32,
  pointsPerPair: 100,
  comboBonus: 25,
  maxCombo: 8,
  maxFrameTime: 0.05,
};

export const COLORS = {
  ink: '#173b31',
  jade: '#238463',
  deepJade: '#174b3c',
  gold: '#f5c36c',
  ivory: '#fff9e6',
  red: '#aa3e33',
  blue: '#28758a',
};

// Dots, bamboo and honor tiles. Each character identifies one face.
export const FACES = {
  A: ['dots', 1], B: ['bamboo', 2], C: ['honor', '中'],
  D: ['dots', 3], E: ['bamboo', 4], F: ['honor', '發'],
  G: ['dots', 5], H: ['bamboo', 3], I: ['honor', '東'],
  J: ['dots', 6], K: ['bamboo', 6], L: ['honor', '南'],
  M: ['dots', 4], N: ['bamboo', 5], O: ['honor', '北'],
};

// A period is an empty space. Moves are whole-line slides with solid edges.
export const LEVELS = [
  { name: 'First Bloom', moves: 8, board: ['.A..', '..A.', 'B.C.', '.B.C'] },
  { name: 'Bamboo Gate', moves: 11, board: ['A..B', '.CA.', 'D.B.', '.D.C'] },
  { name: 'Lotus Walk', moves: 14, board: ['A.B..', '.C.DE', '..A.B', 'D.E.C'] },
  { name: 'Stone Bridge', moves: 16, board: ['.A.B.', 'CD..E', '.F.A.', 'BE.C.', '.D.F.'] },
  { name: 'Lantern Path', moves: 18, board: ['A.B.C', '.DE.F', 'G..A.', '.C.FD', 'E.G.B'] },
  { name: 'Tea Pavilion', moves: 20, board: ['.A.BC', 'DE.F.', '.G.HA', 'F.C.D', 'H.EBG'] },
  { name: 'Jade Stream', moves: 22, board: ['AB.C..', '.DE.FG', 'H..I.A', '.FH.D.', 'GCE.BI'] },
  { name: 'Cloud Terrace', moves: 24, board: ['.ABC.D', 'EF..GH', 'I.J.A.', '.ED.HC', 'G.BFJI'] },
  { name: 'Moon Courtyard', moves: 26, board: ['AB.C.D', '.EFG.H', 'I..JKA', 'CL.F..', 'GDI.EL', '.KBHJ.'] },
  { name: 'Hidden Garden', moves: 30, board: ['ABC.DE', 'FG.HI.', 'J.KLAM', 'N.OD.G', 'HCN.BO', 'ILFEKJ', '.M....'] },
];

export const STORAGE_SLOT = 'mahjong-slide-pairs:v2';
