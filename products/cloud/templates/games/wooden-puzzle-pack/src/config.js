export const VIEW = { width: 400, height: 422, maxDt: 0.05, maxDpr: 2 };
export const SCORE = { progress: 45, combo: 14, clear: 200 };
export const MODES = {
  fit: { label: 'Block Fit', hint: 'Drag the wooden pieces into the grid until every cell is filled.' },
  slide: { label: 'Slide', hint: 'Drag a tile into the empty space. Put the numbers in order.' },
  logic: { label: 'Lanterns', hint: 'Press a lantern to flip it and its neighbors. Turn every light off.' },
};

export const WOODS = [
  ['#ffd89b', '#ce8747', '#8f492b'],
  ['#efac7b', '#b66a47', '#733624'],
  ['#f1c870', '#bd863b', '#754a25'],
  ['#c7c184', '#818453', '#515131'],
  ['#ffca9d', '#d7916f', '#8a4b43'],
  ['#d3ad80', '#9d724f', '#66402e'],
];

// Matching letters form one piece. Each row describes its solved position.
export const LEVELS = [
  { mode: 'fit', name: 'First Cut', rows: ['AAB', 'ACB', 'DCC'] },
  { mode: 'fit', name: 'Oak Inlay', rows: ['AAAA', 'BBCC', 'BDDC', 'BDDD'] },
  { mode: 'fit', name: 'Cedar Quilt', rows: ['AAAB', 'ACBB', 'CCDB', 'CEDD', 'EEED'] },
  { mode: 'fit', name: 'Walnut Mosaic', rows: ['AAABB', 'ACCCB', 'DCCBB', 'DDFFE', 'DFFEE'] },
  // Each value is the index of the tile to slide into the gap, starting solved.
  { mode: 'slide', name: 'The Shuffle', size: 3, path: [7, 4, 3, 6, 7, 8] },
  { mode: 'slide', name: 'Cross Grain', size: 3, path: [5, 4, 1, 2, 5, 8, 7, 6, 3, 0, 1, 4, 7, 8] },
  { mode: 'slide', name: 'The Long Slide', size: 4, path: [14, 10, 6, 5, 9, 13, 12, 8, 4, 0, 1, 5, 4, 8, 9, 10, 11, 7, 3, 2, 6, 7, 11, 15] },
  // Pressing these positions from darkness builds each starting pattern.
  { mode: 'logic', name: 'Last Light', size: 3, switches: [0, 4] },
  { mode: 'logic', name: 'Ember Grid', size: 4, switches: [1, 4, 6, 8, 11, 15] },
  { mode: 'logic', name: 'Midnight Grove', size: 5, switches: [0, 3, 6, 8, 11, 12, 15, 17, 19, 21, 24] },
];
