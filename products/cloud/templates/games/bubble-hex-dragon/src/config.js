export const FIELD = {
  width: 360,
  height: 640,
  columns: 9,
  pitch: 36,
  rowHeight: 31.18,
  radius: 17.4,
  ceiling: 99,
  danger: 449,
  launcherX: 180,
  launcherY: 521,
  speed: 690,
  maxAngle: 1.12,
  matchSize: 3,
};

export const CRYSTALS = {
  A: { light: '#b7fffb', base: '#34e2dd', dark: '#128394', edge: '#d9fffa', mark: 'diamond', note: 659.25 },
  B: { light: '#ffd4e6', base: '#fa769e', dark: '#a52f6b', edge: '#ffe4ea', mark: 'heart', note: 783.99 },
  C: { light: '#fff4bd', base: '#ffcb69', dark: '#b56828', edge: '#fff9d8', mark: 'sun', note: 880 },
  D: { light: '#e6d8ff', base: '#b69aff', dark: '#6e48b4', edge: '#f1e8ff', mark: 'moon', note: 587.33 },
  E: { light: '#ebffb5', base: '#a2df65', dark: '#43834a', edge: '#f4ffd6', mark: 'leaf', note: 523.25 },
};

// Rows alternate between nine and eight cells. Dots are empty slots.
// The opening sequence is followed by draws from the colors still on the board.
export const STAGES = [
  { name: 'Sunlit Cove', misses: 6, opening: 'ABCA', rows: [
    '..AACBB..', '.AAACBB.', '..ACCCB..', '...AA...',
  ] },
  { name: 'Coral Steps', misses: 6, opening: 'CBAC', rows: [
    'BBBAAACCC', 'BBAABACC', '.CAABBBC.', '..CCBB..',
  ] },
  { name: 'Twin Reefs', misses: 6, opening: 'ACBA', rows: [
    'AAACCCBBB', 'AA.CC.BB', '.BBC.AAC.', 'BB....AA', 'CC.....CC',
  ] },
  { name: 'Moonlit Shelf', misses: 6, opening: 'DBAC', rows: [
    '.DDAAACC.', 'DDBBAACC', '.DDBBAAC.', 'CC.BB.DD', '.CC...DD.',
  ] },
  { name: 'Amber Arch', misses: 5, opening: 'CBDA', rows: [
    'CCCDDDAAA', 'CCBBDDAA', 'BBB...ADD', 'BA....AD', 'AAA...DDD',
  ] },
  { name: 'Jade Tides', misses: 5, opening: 'EBDAC', rows: [
    'EEEAAADDD', 'EEAACCBD', 'DDBCCBBBD', 'DDB..BDD', '.AA...EE.', '..AAEE..',
  ] },
  { name: 'Prism Garden', misses: 5, opening: 'ACDBE', rows: [
    'ABBAACCDD', 'ABBACCDD', 'ACCEEBBDD', 'ACEEBBCD', 'DCC...CCD', 'DD....AA',
  ] },
  { name: 'Dragon’s Gate', misses: 5, opening: 'DBECA', rows: [
    'DDDBBBAAA', 'DDEEBBAA', 'CCEEDDBBC', 'CCADDABC', 'CCA.AABCC', '.BB..EE.', '..BB.EE..',
  ] },
  { name: 'Storm Crown', misses: 4, opening: 'ACBDE', rows: [
    'EECAAADDD', 'ECCAABDD', 'BBCCAABBB', 'BBDDEECC', 'AADD.EECA', 'AAB..CCA', '..BB.DD..',
  ] },
  { name: 'Heart of the Tide', misses: 4, opening: 'EDBAC', rows: [
    'ABBDDEECC', 'ABBDDECC', 'AAEEBBCCD', 'CEEDBBDD', 'CCADDDAEE', 'CAABBDDE', '.AAB.DDE.', '..C..E..',
  ] },
];
