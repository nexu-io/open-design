export const WIDTH = 360;
export const HEIGHT = 640;
export const MAX_STEP = 0.05;
export const COMBO_WINDOW = 3;
export const MODES = {
  sort: { label: 'Sort', hint: 'Drag each gem to its matching tray.' },
  pop: { label: 'Pop', hint: 'Tap the bright bubbles first.' },
  stack: { label: 'Stack', hint: 'Move bright coasters. Stack wide to narrow.' },
};

// Each color has its own embossed mark for play without color cues.
export const PALETTE = [
  { light: '#ffd2be', fill: '#ef8b8b', shade: '#ab465d', ink: '#702c46' },
  { light: '#d1ffdf', fill: '#86d8b2', shade: '#3b927e', ink: '#245c58' },
  { light: '#fff2b4', fill: '#edbf66', shade: '#bd7848', ink: '#754330' },
  { light: '#efe0ff', fill: '#b9a0e9', shade: '#7657af', ink: '#503781' },
];

// Pop maps use letters for waves. Stack lanes are listed from front to back as [color, width].
export const STAGES = [
  { mode: 'sort', name: 'Gem Tidy', colors: 2, items: [1, 0, 1, 0, 0, 1] },
  { mode: 'pop', name: 'Soft Bloom', map: ['.AAA.', 'AAAAA', 'AAAAA', '.AAA.'] },
  { mode: 'stack', name: 'Coaster Calm', colors: 1, lanes: [[[0, 1]], [[0, 3]], [[0, 2]]] },
  { mode: 'sort', name: 'Color Drawer', colors: 3, items: [2, 1, 0, 1, 2, 2, 0, 1, 0] },
  { mode: 'pop', name: 'Quiet Ripples', map: ['.BBB.', 'BAAAB', 'BAAAB', 'BAAAB', '.BBB.'] },
  { mode: 'stack', name: 'Pair of Pillars', colors: 2, lanes: [[[1, 1], [0, 1]], [[0, 3], [1, 2]], [[1, 3], [0, 2]]] },
  { mode: 'sort', name: 'The Jewel Box', colors: 4, items: [3, 0, 2, 1, 1, 3, 0, 2, 2, 1, 3, 0, 0, 2, 1, 3] },
  { mode: 'pop', name: 'Golden Spiral', map: ['CCCCCC', 'CAAAAC', 'CABABC', 'CABBBC', 'CAAAAC', 'CCCCCC'] },
  { mode: 'stack', name: 'Three Towers', colors: 3, lanes: [[[2, 3], [0, 2], [1, 1]], [[0, 3], [1, 2], [2, 1]], [[1, 3], [2, 2], [0, 1]]] },
  { mode: 'pop', name: 'Last Light', map: ['.DDDD.', 'DCCCCD', 'DCBBCD', 'DCBACD', 'DCBBCD', 'DCCCCD', '.DDDD.'] },
];

export function boardFor(stage) {
  if (stage.mode === 'pop') {
    const rows = stage.map.length;
    const cols = stage.map[0].length;
    const gap = rows >= 6 ? 47 : 50;
    return {
      targets: [],
      items: stage.map.flatMap((row, r) => Array.from(row).flatMap((letter, c) => letter === '.' ? [] : [{
        id: r * cols + c, color: letter.charCodeAt(0) - 65,
        x: 180 + (c - (cols - 1) / 2) * gap, y: 377 + (r - (rows - 1) / 2) * gap, r: gap * .39,
      }])),
    };
  }
  const stack = stage.mode === 'stack';
  const cols = stack ? stage.lanes.length : stage.colors === 2 ? 3 : stage.colors;
  const gap = cols === 4 ? 68 : 85;
  const sortTop = stack ? 0 : 326 - (Math.ceil(stage.items.length / cols) - 1) * 25.5;
  const layout = (data, id, c, row) => ({
    id, color: data[0], size: data[1], lane: c, depth: row,
    x: 180 + (c - (cols - 1) / 2) * gap, y: (stack ? 260 : sortTop) + row * (stack ? 58 : 51), r: 20,
  });
  return {
    targets: Array.from({ length: stage.colors }, (_, color) => ({
      color, x: 180 + (color - (stage.colors - 1) / 2) * (stage.colors === 4 ? 72 : 100),
      y: 519, w: stage.colors === 4 ? 64 : 84, h: stack ? 91 : 67, stack: [],
    })),
    items: stack
      ? stage.lanes.flatMap((lane, c) => lane.map((data, row) => layout(data, c * 10 + row, c, row)))
      : stage.items.map((color, id) => layout([color], id, id % cols, Math.floor(id / cols))),
  };
}
