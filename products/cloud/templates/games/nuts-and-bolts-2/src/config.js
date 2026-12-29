export const TUNING = {
  width: 390,
  maxFrame: 0.05,
  slideTime: 0.18,
  dragThreshold: 13,
  fitPoints: 100,
  comboPoints: 35,
  clearPoints: 450,
  spareMovePoints: 15,
};

export const METALS = {
  brass: ['#fff5c1', '#ffcd68', '#ba641b', '#5b2a14'],
  silver: ['#f0ffff', '#a7c5d2', '#56788d', '#223949'],
  copper: ['#ffefd8', '#e99668', '#a64d31', '#522b2b'],
};

// Row-major layouts. Zero is a free socket. A part's number is its target.
export const STAGES = [
  { name: 'First Fit', cols: 2, rows: 2, par: 2, limit: 10, board: [0, 1, 3, 2] },
  { name: 'Bench Test', cols: 3, rows: 2, par: 5, limit: 16, board: [4, 1, 3, 2, 0, 5] },
  { name: 'Side Shift', cols: 3, rows: 2, par: 9, limit: 24, board: [4, 3, 5, 2, 0, 1] },
  { name: 'Twin Bays', cols: 3, rows: 3, par: 10, limit: 28, board: [2, 0, 5, 4, 1, 3, 0, 7, 6] },
  { name: 'Cross Thread', cols: 3, rows: 3, par: 15, limit: 36, board: [2, 5, 3, 4, 8, 0, 7, 6, 1] },
  { name: 'Full Turn', cols: 3, rows: 3, par: 20, limit: 48, board: [4, 6, 1, 8, 0, 2, 3, 7, 5] },
  { name: 'Wide Gauge', cols: 4, rows: 3, par: 21, limit: 54, board: [3, 4, 0, 8, 1, 5, 9, 7, 10, 2, 0, 6] },
  { name: 'Pressure Fit', cols: 4, rows: 3, par: 23, limit: 60, board: [3, 5, 6, 4, 1, 0, 9, 11, 10, 2, 8, 7] },
  { name: 'Fine Tolerance', cols: 4, rows: 4, par: 26, limit: 70, board: [6, 3, 4, 12, 1, 2, 0, 11, 9, 10, 5, 7, 13, 14, 8, 0] },
  { name: 'Master Fit', cols: 4, rows: 4, par: 34, limit: 90, board: [0, 1, 4, 3, 10, 7, 6, 2, 5, 14, 15, 8, 13, 12, 9, 11] },
];
