export const COLS = 5;
export const ROWS = 6;
export const FALL_TIME = 0.32;
export const MAX_DT = 0.05;
export const STORAGE_SLOT = 'number-link-2248:v2';

// Digits are powers of two relative to the stage offset. Rows read top to bottom.
export const STAGES = [
  { name: 'First Sprout', goal: 16, moves: 12, offset: 0, rows: ['11223', '23112', '12321', '21132', '13221', '22113'] },
  { name: 'Clover Bend', goal: 128, moves: 12, offset: 0, rows: ['12132', '21321', '11223', '23113', '12231', '32112'] },
  { name: 'Honey Hill', goal: 256, moves: 11, offset: 0, rows: ['21431', '13242', '22134', '31214', '12321', '24113'] },
  { name: 'Fern Hollow', goal: 512, moves: 11, offset: 1, rows: ['21342', '14213', '23414', '32124', '43231', '11322'] },
  { name: 'Pear Grove', goal: 1024, moves: 10, offset: 1, boost: 1, rows: ['21542', '14315', '25134', '32425', '43215', '11324'] },
  { name: 'Sun Orchard', goal: 2048, moves: 10, offset: 2, boost: 1, rows: ['24512', '31435', '24254', '52314', '43152', '21123'] },
  { name: 'Amber Ridge', goal: 4096, moves: 9, offset: 2, boost: 2, rows: ['26134', '14256', '32345', '61426', '45316', '11243'] },
  { name: 'High Meadow', goal: 8192, moves: 9, offset: 3, boost: 2, rows: ['26341', '41563', '13256', '62416', '45132', '21124'] },
  { name: 'Golden Summit', goal: 16384, moves: 8, offset: 3, boost: 3, rows: ['37416', '15647', '24571', '73267', '61235', '21314'] },
  { name: 'Endless Meadow', goal: 0, moves: Infinity, offset: 0, rows: ['11223', '23112', '12321', '21132', '13221', '22113'] },
];

// Highlight, body and base colors for each bubble material.
export const PALETTES = [
  ['#ffe8a1', '#f5b943', '#ad571b'],
  ['#def6a0', '#91be4d', '#406921'],
  ['#ffaf95', '#ed684f', '#9b3028'],
  ['#a6f4e9', '#40bfae', '#176760'],
  ['#e8c8ff', '#a579d7', '#614089'],
  ['#b9dfff', '#57a5e6', '#2a529a'],
  ['#ffe1ed', '#e783b4', '#9c3d72'],
  ['#fff7b3', '#e2a350', '#8c4724'],
];

export function formatValue(value) {
  if (value < 10000) return String(value);
  if (value < 1e9) {
    const unit = value < 1e6 ? 1e3 : 1e6;
    return (value / unit).toFixed(1).replace(/\.0$/, '') + (unit === 1e3 ? 'K' : 'M');
  }
  return value.toExponential(1).replace('+', '');
}
