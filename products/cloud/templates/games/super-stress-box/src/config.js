export const VIEW = { width: 390, height: 750 };
export const RULES = { pairScore: 100, comboBonus: 25, maxStep: 0.05 };
export const TREASURES = {
  a: { name: 'Garnet', colors: ['#ffbcae', '#e96565', '#902e47'] },
  b: { name: 'Citrus', colors: ['#fff0b3', '#f8b750', '#a96032'] },
  c: { name: 'Mint leaf', colors: ['#ddf4a6', '#86c878', '#33735d'] },
  d: { name: 'Sea glass', colors: ['#bcffec', '#57c7cb', '#286382'] },
  e: { name: 'Amethyst', colors: ['#f3d7ff', '#b990e3', '#65488f'] },
  f: { name: 'Pearl', colors: ['#fff3d9', '#f3b8a8', '#a86671'] },
  g: { name: 'Fig', colors: ['#f6b1d4', '#cd69a4', '#734572'] },
  h: { name: 'Quartz', colors: ['#f9fcff', '#b0c4ec', '#526695'] },
};

// Cells are space-separated. A dot is empty. In a stack like ab, a covers b.
export const STAGES = [
  { name: 'First Finds', slots: 3, rows: ['a b c', 'c a b'] },
  { name: 'Morning Market', slots: 3, rows: ['b a d', 'c d a', 'b . c'] },
  { name: 'Glass Garden', slots: 3, rows: ['e d b a', 'c a e d', 'b c . .'] },
  { name: 'Layer Cake', slots: 3, rows: ['ac f b d', 'd a bf c'] },
  { name: 'The Curio Case', slots: 3, rows: ['be d f g', 'b eg c d', 'g f c g'] },
  { name: 'Pearl Pantry', slots: 3, rows: ['hc b f d', 'c db h fa', 'a g g .'] },
  { name: 'Pressed Leaves', slots: 3, rows: ['cd a fe b', 'a ec d bh', 'h f g g'] },
  { name: 'After the Rain', slots: 3, rows: ['dg b ha f', 'h fa d bc', 'g c e e'] },
  { name: 'Velvet Drawer', slots: 2, rows: ['aec hd b cf', 'a db h f', 'g g ec c'] },
  { name: 'The Last Drawer', slots: 2, rows: ['agc h bf de', 'a dh b fa', 'gc e h h', 'a . . .'] },
];

export function boardCells(stage) {
  const rows = stage.rows.map(row => row.split(' '));
  const columns = Math.max(...rows.map(row => row.length));
  const step = columns > 3 ? 80 : 96;
  return rows.flatMap((row, rowIndex) => row.flatMap((stack, column) => stack === '.' ? [] : [{
    id: rowIndex * columns + column,
    row: rowIndex,
    column,
    stack,
    x: VIEW.width / 2 + (column - (columns - 1) / 2) * step,
    y: 350 + (rowIndex - (rows.length - 1) / 2) * 91,
  }]));
}

export function trayPoint(index, slots) {
  return { x: VIEW.width / 2 + (index - (slots - 1) / 2) * 72, y: 648 };
}
