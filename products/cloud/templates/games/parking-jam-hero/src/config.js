export const RULES = {
  maxStrikes: 3,
  baseScore: 100,
  comboStep: 25,
  perfectBonus: 300,
  exitSeconds: 0.57,
  bumpSeconds: 0.28,
  swipeThreshold: 15,
  maxDelta: 0.05,
};

export const PALETTES = [
  { paint: 0xff674b, roof: 0xff9679 },
  { paint: 0x22cbb2, roof: 0x8ff4da },
  { paint: 0xffbd40, roof: 0xffe295 },
  { paint: 0x6b9dff, roof: 0xb1caff },
  { paint: 0xce77fa, roof: 0xebb1ff },
  { paint: 0xff729d, roof: 0xffb9cc },
];

export const DIRECTIONS = {
  N: { x: 0, z: -1 },
  E: { x: 1, z: 0 },
  S: { x: 0, z: 1 },
  W: { x: -1, z: 0 },
};

// Repeated letters are the cells of one vehicle. Directions follow alphabetical order.
export const LEVELS = [
  { name: 'First Shift', district: 'Old Town', headings: 'WSEN', rows: [
    '.....', '.AA..', '...B.', '.CCB.', '.D...', '.D...',
  ] },
  { name: 'Market Run', district: 'Old Town', headings: 'SWSNEN', rows: [
    '..A..', '..ABB', '.....', '.D.C.', '.D.C.', '..EE.', 'F....', 'F....',
  ] },
  { name: 'School Rush', district: 'Old Town', headings: 'WSENESN', rows: [
    '.AA...', '....B.', 'D.CCB.', 'D.....', '.EE.F.', '....F.', '..G...', '..G...',
  ] },
  { name: 'Harbor Shift', district: 'Docklands', headings: 'SESWNESN', rows: [
    '..A...', '..ABBB', 'C.....', 'C.DD.E', '.....E', '.FFF..', 'G...H.', 'G...H.',
  ] },
  { name: 'Cross Traffic', district: 'Docklands', headings: 'ESENENNWN', rows: [
    'AA....', '..B..D', '..BCCD', '.....D', '.EE.F.', '....F.', 'G.HHI.', 'G...I.',
  ] },
  { name: 'Night Market', district: 'Docklands', headings: 'ESENENNWNE', rows: [
    'AA....', '..B..D', '..BCCD', '.....D', '.EE.F.', 'G...F.', 'G.HH.I', 'JJ...I',
  ] },
  { name: 'Double Parked', district: 'Midtown', headings: 'SESSWSNSEEN', rows: [
    '..A....', '..ABBB.', 'C.....D', 'C.EE..D', '..F.G..', '..F.G.H', 'II....H', '.JJ.K..', '....K..',
  ] },
  { name: 'Crosstown', district: 'Midtown', headings: 'ESESENNWSNEW', rows: [
    'AA.....', '..B.CCC', '..B.D..', '.EE.D.F', '......F', 'G.HHH..', 'G...I.J', '.KK.I.J', '...LL..',
  ] },
  { name: 'Rush Hour', district: 'Midtown', headings: 'SWSENWSSESWSE', rows: [
    '..A.BB.', '..A...C', 'DDD...C', '.E.FFF.', '.E..G.H', 'II..G.H', '..J.KKK', '..J...L', 'MM....L',
  ] },
  { name: 'Gridlock Grand Prix', district: 'Central City', headings: 'ESSWSWSNENWSNEE', rows: [
    '.AAA...', 'B....C.', 'B.DD.C.', '..E.FF.', 'G.E...H', 'G..II.H', '.J...KK', '.J.L..M', 'NN.L..M', '..OO...',
  ] },
];
