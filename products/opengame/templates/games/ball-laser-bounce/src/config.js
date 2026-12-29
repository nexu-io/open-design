export const FIELD = Object.freeze({
  width: 360,
  height: 640,
  left: 19,
  right: 341,
  top: 81,
  floor: 558,
  columns: 7,
  columnWidth: 46,
  rowHeight: 43,
  dangerRow: 10,
  radius: 3.6,
  speed: 505,
  launchInterval: 0.062,
  initialBalls: 10,
  maxBalls: 56,
  volleyLimit: 15,
  recallDuration: 0.46,
});

export const COLORS = Object.freeze({
  background: '#070a17',
  cyan: '#5cf9ff',
  mint: '#7cffbd',
  violet: '#b498ff',
  pink: '#ff75dc',
  gold: '#ffd785',
  danger: '#ff608e',
  white: '#f1fcff',
});

export const TILES = Object.freeze({
  s: { shape: 'square', color: COLORS.cyan },
  t: { shape: 'triangle', color: COLORS.pink },
  u: { shape: 'inverted', color: COLORS.gold },
  h: { shape: 'hexagon', color: COLORS.violet },
  R: { effect: 'row', color: COLORS.pink, damage: 12 },
  C: { effect: 'column', color: COLORS.cyan, damage: 12 },
  X: { effect: 'cross', color: COLORS.violet, damage: 14 },
  N: { effect: 'nova', color: COLORS.gold, damage: 18 },
  O: { effect: 'orb', color: COLORS.mint },
});

// Rows are listed from the first deployed to the last. The opening three deploy together.
// A letter selects a tile and the number sets its HP. A dot leaves that column open.
export const STAGES = [
  { name: 'First Light', rows: [
    '. h8 . R3 . h8 .',
    't7 . s11 . s11 . u7',
    '. s8 O . C3 s8 .',
    's11 . t9 X4 u9 . s11',
    '. h12 . O . h12 .',
    's14 u10 . N5 . t10 s14',
  ] },
  { name: 'Split Signal', rows: [
    's13 . C4 . C4 . s13',
    '. t10 . h14 . u10 .',
    'R4 . O s15 O . R4',
    't12 s16 . . . s16 u12',
    '. h18 . X6 . h18 .',
    'N6 . s20 . s20 . N6',
  ] },
  { name: 'Prism Garden', rows: [
    'h16 . t12 . u12 . h16',
    '. O . X5 . O .',
    'u14 h17 . N5 . h17 t14',
    '. R5 h20 . h20 R5 .',
    'h22 . . C6 . . h22',
    't19 . h24 O h24 . u19',
    '. N7 . h26 . N7 .',
  ] },
  { name: 'Sidewinder', rows: [
    '. t16 u16 . . . C5',
    's18 . . t15 u15 . .',
    'R5 . O . h20 h20 .',
    '. C6 t19 u19 . . h22',
    'h23 . . N6 . O .',
    '. . h25 . t23 u23 X7',
    'X7 s25 . . . s25 .',
  ] },
  { name: 'Cross Current', rows: [
    's22 . X6 . X6 . s22',
    'R6 t19 . h25 . u19 R6',
    '. . O C6 O . .',
    'h26 . t23 . u23 . h26',
    '. C7 h28 X7 h28 C7 .',
    's30 N8 . . . N8 s30',
    's33 . O h34 O . s33',
  ] },
  { name: 'Nova Chamber', rows: [
    '. h26 . N6 . h26 .',
    't23 N6 s25 . s25 N6 u23',
    '. O . X7 . O .',
    'h30 . u26 N8 t26 . h30',
    '. R7 . h32 . R7 .',
    's33 . O . O . s33',
    'N9 h35 . C8 . h35 N9',
    '. s36 . N9 . s36 .',
  ] },
  { name: 'Afterimage', rows: [
    'u25 h27 . O . h27 t25',
    '. . t29 X7 u29 . .',
    'R7 . h30 . h30 . R7',
    't29 C8 . . . C8 u29',
    '. s33 h34 . h34 s33 .',
    'N8 . . O . . N8',
    'u34 h37 . X9 . h37 t34',
    '. C9 . s40 . C9 .',
  ] },
  { name: 'Voltage Gate', rows: [
    's30 C7 . h33 . C7 s30',
    '. t30 . N8 . u30 .',
    'X8 . O s35 O . X8',
    's36 . h36 R8 h36 . s36',
    's37 t34 . . . u34 s37',
    '. N9 . h39 . N9 .',
    'C9 . O s42 O . C9',
    'h43 X10 . s44 . X10 h43',
  ] },
  { name: 'Pulse Engine', rows: [
    '. h34 X8 . X8 h34 .',
    'N8 . t33 O u33 . N8',
    's37 R8 . h38 . R8 s37',
    '. u35 C9 . C9 t35 .',
    'h40 . N9 O N9 . h40',
    '. X10 . s43 . X10 .',
    's44 . h46 R10 h46 . s44',
    't44 C10 . O . C10 u44',
    '. h47 . N11 . h47 .',
  ] },
  { name: 'Event Horizon', rows: [
    'h38 . R8 X9 R8 . h38',
    'u35 C9 . O . C9 t35',
    '. h39 N9 . N9 h39 .',
    's41 . t39 X10 u39 . s41',
    '. O h43 C10 h43 O .',
    'N10 h45 . . . h45 N10',
    'u44 . R10 h47 R10 . t44',
    's48 X11 . O . X11 s48',
    '. h49 C11 N12 C11 h49 .',
    'h51 . u48 X12 t48 . h51',
  ] },
].map(stage => ({ ...stage, rows: stage.rows.map(row => row.split(' ')) }));

export function endlessRow(turn, random) {
  const columns = Array.from({ length: FIELD.columns }, (_, i) => i);
  for (let i = columns.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [columns[i], columns[j]] = [columns[j], columns[i]];
  }
  const row = Array(FIELD.columns).fill('.');
  const hp = Math.min(240, 7 + Math.floor(turn * 1.65));
  const shapes = ['s', 't', 'u', 'h'];
  for (const col of columns.slice(0, Math.min(5, 3 + Math.floor(turn / 8)))) {
    row[col] = shapes[Math.floor(random() * shapes.length)] + (hp + Math.floor(random() * 5));
  }
  row[columns[5]] = ['R', 'C', 'N', 'X'][turn % 4] + Math.min(22, 3 + Math.floor(turn / 5));
  if (turn % 3 !== 1) row[columns[6]] = 'O';
  return row;
}
