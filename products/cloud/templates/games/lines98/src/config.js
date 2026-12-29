export const SIZE = 9;
export const LINE_LENGTH = 5;
export const MAX_DT = 1 / 30;

export const GEMS = [
  { light: '#ff9b9d', mid: '#ed5366', dark: '#8a1d44', glow: '#ff8794' },
  { light: '#a2ffe0', mid: '#30cda9', dark: '#087969', glow: '#7effd0' },
  { light: '#bde6ff', mid: '#639fff', dark: '#2a48a0', glow: '#9ecbff' },
  { light: '#ffef9e', mid: '#edb63d', dark: '#a45b0d', glow: '#ffe083' },
  { light: '#efbfff', mid: '#b779f1', dark: '#642c9e', glow: '#dba8ff' },
  { light: '#ffd0a7', mid: '#ed8b4e', dark: '#a2412a', glow: '#ffb386' },
  { light: '#f3fdff', mid: '#9fc4cb', dark: '#426b80', glow: '#daf9ff' },
];

// A–G refer to palette entries. Unlisted rows and trailing cells are empty.
export const LEVELS = [
  { name: 'First Bloom', goal: 2, colors: 4, batch: 3, rows: [
    '.B.....D', '.....C', '.....A', '.AAAA..B', '', '...D', '......C', '.CBBBB',
  ] },
  { name: 'Tide Pools', goal: 2, colors: 4, batch: 3, rows: [
    '......D', '..B..A', '..B', '..B...C', '..B.....A', '......D', '...B.C', '.C...D', '....A',
  ] },
  { name: 'Glass Garden', goal: 3, colors: 4, batch: 3, rows: [
    '...D..A', '.C....D', '..C.B', '...C...B', '....C', '.......C', '.B.D', '......A', 'A...D',
  ] },
  { name: 'Violet Hour', goal: 3, colors: 5, batch: 3, rows: [
    '.E...A', '...D...B', 'C...E', '.C..E..A', '..C.E', '.D.C...B', '......C', '.E...A', '...B..D',
  ] },
  { name: 'Sunstone', goal: 4, colors: 5, batch: 3, rows: [
    '...D...E', '.AC..B', 'D.DDD...D', '..B....C', '...DD', 'A.....E', '..D.B', '.E...B..C', '....A',
  ] },
  { name: 'Prism Drift', goal: 4, colors: 5, batch: 3, rows: [
    '.D..C...B', '..B..E', '.E..C..A', '....C', 'A...C..D', '.B......E', '......C', '..D.A', 'E...B..D',
  ] },
  { name: 'Ember Path', goal: 4, colors: 6, batch: 3, rows: [
    '.F..F..A', '..C..F..B', 'D.....F', '.A.....F', '.....D', '...F...C', '.E..B...A', 'D....B.E', '...CA',
  ] },
  { name: 'Moon Glass', goal: 5, colors: 6, batch: 3, rows: [
    '.C..B..D', '..F....E', 'A...B..A', '....B..D', '.BB.B', '...DB.B', 'E..B....C', '.A..F..E', 'D....F',
  ] },
  { name: 'Silver Current', goal: 5, colors: 7, batch: 3, rows: [
    '...F..E', '.B.....GA', '..D...GF', 'C....G', '.F..G...D', '.......G', 'A..B..E', '..C.D..A', 'F....BE',
  ] },
  { name: 'Grand Mosaic', goal: 6, colors: 7, batch: 3, rows: [
    'A..F..B.G', '.D..CG', 'B....C..F', '.G..CCC.E', '...C.C', 'F..D.C..B', '.E....A', '..B.G..F', 'D..A...E',
  ] },
];
