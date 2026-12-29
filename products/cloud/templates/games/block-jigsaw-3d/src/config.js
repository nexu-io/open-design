export const COLORS = [0xff7964, 0x9b7bfa, 0x5bd9b0, 0xffc557, 0x66aaff, 0xf594cb, 0x43cce1, 0xc0dc67];
export const RULES = { pointsPerCell: 100, streakSeconds: 6, timeLimits: [45, 50, 55, 65, 70, 75, 80, 85, 95, 105] };

// Each letter marks one piece in a solved tray. Dots mark cutouts.
// Spin scrambles the pieces in dock order, counting clockwise quarter turns.
export const LEVELS = [
  { name: 'First Fit', rows: ['AAB', 'ACB', 'CCB'], spin: [0, 0, 0] },
  { name: 'Side Pocket', rows: ['AAB.', 'ACBB', 'DCCC', 'DDD.'], spin: [1, 3, 0, 2] },
  { name: 'Soft Steps', rows: ['AA..', 'ABBC', 'DBCC', 'DDEC', '.EEE'], spin: [3, 1, 2, 0, 3] },
  { name: 'Crosscut', rows: ['.AA.', '.AB.', 'CCBB', 'CDDE', '.DDE', '..EE'], spin: [2, 1, 3, 1, 0] },
  { name: 'Crown Jewel', rows: ['A.C.E', 'AACEE', 'BAADE', 'BBDDD', '.BB..'], spin: [1, 3, 2, 2, 1] },
  { name: 'Long Weekend', rows: ['AA.BB', 'ACBBB', 'ACCDE', 'FCDDE', 'FFDEE'], spin: [2, 3, 1, 1, 0, 3] },
  { name: 'The Arch', rows: ['AABCC', 'ABBBC', 'DD.EE', 'DF.EG', 'FF.GG'], spin: [1, 2, 1, 3, 2, 1, 0] },
  { name: 'Hourglass', rows: ['AABBC', 'AABBC', '.DBCC', '.DDE.', '.FEE.', 'FFGEG', 'FFGGG'], spin: [0, 2, 3, 1, 2, 0, 3] },
  { name: 'Keyhole', rows: ['.ABB.', 'AABCC', 'DDBCC', '.DEEF', '.D.EF', '.GGFF', 'GGHHH'], spin: [2, 1, 3, 2, 0, 3, 1, 2] },
  { name: 'Grand Mosaic', rows: ['.AAB..', 'AACBBB', 'DDCCBE', 'DDFCEE', 'DFFGGE', '.FFGHH', '..GGHH'], spin: [3, 1, 2, 3, 1, 2, 1, 3] },
];
