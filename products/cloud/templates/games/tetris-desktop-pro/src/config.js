export const FIELD = { columns: 10, rows: 16 };
export const TIMING = { lock: 0.44, lockResets: 8, repeatDelay: 0.15, repeatRate: 0.055, softRepeat: 0.035 };
export const SCORING = { clears: [0, 100, 300, 550, 1100], extraRow: 450, combo: 85, softDrop: 1, hardDrop: 2 };
export const STORAGE_SLOT = 'arcade-block-drop.v2';

export const PALETTE = {
  rail: ['#a0fff6', '#36dfd9', '#197ca0'],
  bridge: ['#d3b3ff', '#9467fb', '#5534b7'],
  stair: ['#ffbdb2', '#ff776f', '#bb415f'],
  corner: ['#ffedac', '#ffc15c', '#bb6c37'],
  beam: ['#a7d6ff', '#599dff', '#3355b8'],
  kite: ['#ffaee9', '#ed68c3', '#a63888'],
  fork: ['#cbffad', '#8add65', '#3e994e'],
  slag: ['#8dadd0', '#536e96', '#304365'],
};

// Offsets are relative to each piece's rotation pivot.
export const SHAPES = {
  rail: [[-1, 0], [0, 0], [1, 0], [2, 0]],
  bridge: [[-1, 0], [0, 0], [1, 0], [-1, -1], [1, -1]],
  stair: [[-1, 0], [0, 0], [0, -1], [1, -1]],
  corner: [[-1, 0], [0, 0], [1, 0], [1, -1]],
  beam: [[-1, 0], [0, 0], [1, 0]],
  kite: [[-1, 0], [0, 0], [1, 0], [0, -1], [0, 1]],
  fork: [[-1, -1], [0, -1], [-1, 0], [0, 0], [-1, 1]],
};

// Foundation rows read from top to bottom. Dots are empty cells.
export const STAGES = [
  { name: 'First Light', goal: 4, gravity: 0.90, rows: ['#########.', '#########.', '#########.', '#########.'], opening: ['rail', 'beam', 'corner'], hint: 'Rotate the rail into the right-hand well.' },
  { name: 'Side Channel', goal: 5, gravity: 0.79, rows: ['.#########', '.#########'], opening: ['beam', 'stair'] },
  { name: 'Split Current', goal: 6, gravity: 0.69, rows: ['###...####', '###...####'], opening: ['bridge', 'beam'] },
  { name: 'Step Ladder', goal: 7, gravity: 0.60, rows: ['.......###', '####...###', '####...###'], opening: ['fork', 'beam'] },
  { name: 'Cross Signal', goal: 8, gravity: 0.52, rows: ['....###...', '##..###.##', '###.###.##'], opening: ['kite', 'rail'] },
  { name: 'Deep Cut', goal: 9, gravity: 0.46, rows: ['#####.####', '#####.####', '#####.####', '#####.####'], opening: ['rail', 'corner'] },
  { name: 'Pressure Lock', goal: 10, gravity: 0.39, rows: ['##.....###', '##..##.###', '##..##.###'], opening: ['beam', 'rail', 'stair'] },
  { name: 'Twin Wells', goal: 11, gravity: 0.34, rows: ['.########.', '.########.', '.########.'], opening: ['rail', 'beam', 'bridge'] },
  { name: 'Voltage Rise', goal: 13, gravity: 0.29, rows: ['......####', '###..#####', '###..#####', '###..#####'], opening: ['fork', 'rail'] },
  { name: 'Redline', goal: 15, gravity: 0.23, rows: ['##....#...', '##.####.##', '##.####.##', '##.####.##'], opening: ['rail', 'beam', 'corner'] },
];
export const ENDLESS = { name: 'Endless', goal: 0, gravity: 0.82, rows: [], opening: [] };
export const MODES = [...STAGES, ENDLESS];
