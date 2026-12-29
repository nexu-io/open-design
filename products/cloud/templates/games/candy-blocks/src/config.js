export const FIELD = { width: 420, height: 746.667, x: 35, y: 184, cols: 7, rows: 9, cell: 50 };

export const RULES = {
  minGroup: 2,
  streakWindow: 2.4,
  maxStreak: 5,
  stepLimit: 0.05,
  animationTime: 0.28,
};

// Highlight, body, edge and the symbol stamped into each candy.
export const CANDIES = [
  { name: 'Raspberry', light: '#ffb4cc', body: '#f04582', dark: '#8a1a52', mark: 'heart' },
  { name: 'Tangerine', light: '#ffebaa', body: '#ff9a36', dark: '#9e451b', mark: 'diamond' },
  { name: 'Lime', light: '#ecffa3', body: '#94d449', dark: '#447326', mark: 'leaf' },
  { name: 'Blueberry', light: '#b1f5ff', body: '#3bbce8', dark: '#245b9c', mark: 'ring' },
  { name: 'Grape', light: '#eed0ff', body: '#a875ee', dark: '#59338d', mark: 'star' },
  { name: 'Guava', light: '#aeffed', body: '#48d8ab', dark: '#257964', mark: 'swirl' },
];

// Openings read from top to bottom. Dots leave empty space above the stack.
export const STAGES = [
  { name: 'First Batch', goal: 620, interval: 7.0, batch: 3, colors: 4, opening: ['..11...', '001122.', '0012233', '0112233', '3300122'] },
  { name: 'Jelly Steps', goal: 710, interval: 6.5, batch: 3, colors: 4, opening: ['...2...', '.002.11', '3002231', '3311233', '2200113'] },
  { name: 'Grape Glaze', goal: 770, interval: 6.2, batch: 3, colors: 5, opening: ['..44...', '..441..', '2201144', '2233114', '0032244', '0312200'] },
  { name: 'Sugar Spiral', goal: 850, interval: 5.9, batch: 4, colors: 5, opening: ['....3..', '44.333.', '410223.', '1102244', '3024433', '3300112'] },
  { name: 'Fruit Mosaic', goal: 1280, interval: 5.6, batch: 4, colors: 5, opening: ['.3...0.', '.332.00', '1132240', '1002441', '4003111', '4423322', '1124400'] },
  { name: 'Mint Ribbons', goal: 1420, interval: 5.3, batch: 4, colors: 6, opening: ['..5....', '..52.4.', '115204.', '1002044', '3500334', '3553311', '1122244'] },
  { name: 'Double Dip', goal: 1520, interval: 5.0, batch: 4, colors: 6, opening: ['4....1.', '4.5..10', '4355510', '4332210', '0202333', '0204455', '1125533'] },
  { name: 'Sugar Rush', goal: 1710, interval: 4.7, batch: 5, colors: 6, opening: ['..0....', '..04.2.', '330452.', '3054551', '1102241', '5022244', '5330011'] },
  { name: 'Candy Cascade', goal: 1880, interval: 4.3, batch: 5, colors: 6, opening: ['...5..4', '.3.5.24', '.325324', '1322320', '1150033', '4551144', '2204555'] },
  { name: 'Sweet Finale', goal: 2100, interval: 4.0, batch: 5, colors: 6, opening: ['.1.4..3', '.134.33', '0134512', '2305512', '2201124', '3450044', '5513322'] },
];
