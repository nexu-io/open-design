export const GRID = 6;
export const EXIT_ROW = 2;
export const BOARD = { x: 36, size: 306, cell: 51 };
export const STORAGE_SLOT = 'escape-parking-jam.v2';
export const MAX_DT = 0.05;

// A letter marks a vehicle. X is the escape car. A dot is open asphalt.
export const LEVELS = [
  { name: 'First Exit', par: 2, rows: ['......', '...A..', 'XX.A..', '......', '.BB...', '....CC'] },
  { name: 'Corner Store', par: 3, rows: ['....A.', '....A.', 'XX..A.', '......', '..BBBC', '.....C'] },
  { name: 'Loading Bay', par: 4, rows: ['....A.', '....AB', 'XX..AB', '.....C', '..DDDC', '.....C'] },
  { name: 'Market Row', par: 5, rows: ['..ABBB', '..A..C', 'XXA..C', '.D...E', '.D...E', '..FFF.'] },
  { name: 'Bus Lane', par: 6, rows: ['.A..BB', '.A..C.', 'XX..CF', '.D..CF', '.D...F', '.DEEE.'] },
  { name: 'Rush Hour', par: 7, rows: ['.A..BB', '.A....', 'XXC..F', '..CD.F', '..CD.F', '..EEE.'] },
  { name: 'The Overpass', par: 9, rows: ['..ABBB', '..A..C', 'XXA..C', '.DHHEC', '.D..E.', '..FFF.'] },
  { name: 'Night Market', par: 12, rows: ['A.BCCC', 'A.B..D', 'XXB..D', '....FD', 'EEE.F.', '..GGG.'] },
  { name: 'Gridlock', par: 15, rows: ['..ABBB', '..AF.C', 'XXAF.C', '.D.FEC', '.DHHE.', '......'] },
  { name: 'Last Light', par: 17, rows: ['..B...', '..B.AD', 'XXB.AD', '.E..FD', '.ECCF.', '..GGG.'] },
];

export const PAINT = [
  ['#82efdf', '#2caeab', '#126368'],
  ['#8cbbff', '#4b76d2', '#253a80'],
  ['#ff99aa', '#d95774', '#802e57'],
  ['#baaaff', '#7963cb', '#48387e'],
  ['#aadd8b', '#63a262', '#35563e'],
  ['#ffd1a2', '#d68853', '#804f39'],
];

export const ESCAPE_PAINT = ['#fff2ad', '#ffbd45', '#bf671e'];
