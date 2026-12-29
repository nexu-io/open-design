export const ROWS = 7;
export const COLS = 7;
export const PULSE_CHARGE = 24;
export const TIMING = { swap: .16, clear: .27, fall: .30, shuffle: .28, hint: 6.5 };

// Sprite gradients run from highlight to shadow. Indexes are used in stage goals.
export const CREATURES = [
  { name: 'Clownfish', light: '#ffe29a', base: '#ff9c43', dark: '#d34826', ink: '#782c43' },
  { name: 'Blue tang', light: '#aaf5ff', base: '#46a6ff', dark: '#2855d5', ink: '#273e93' },
  { name: 'Sea star', light: '#ffe4e5', base: '#ff83ad', dark: '#d93d85', ink: '#8c326d' },
  { name: 'Sea turtle', light: '#eaffaa', base: '#8de263', dark: '#27a36f', ink: '#176558' },
  { name: 'Jellyfish', light: '#f5d7ff', base: '#ba91ff', dark: '#7445d0', ink: '#563585' },
  { name: 'Scallop', light: '#fff1ac', base: '#ffd765', dark: '#de8c2c', ink: '#915233' },
];

// Dots are open water, # is reef rock, and o is a pearl under a tile.
export const LEVELS = [
  { name: 'Sunlit Shallows', seed: 215, kinds: 5, moves: 23, goals: { 0: 14, 1: 10 } },
  { name: 'Anemone Alley', seed: 853, kinds: 5, moves: 22, goals: { 2: 16, 3: 12 }, reef: ['#.....#', '.......', '.......', '.......', '.......', '.......', '#.....#'] },
  { name: 'Pearl Nursery', seed: 398, kinds: 5, moves: 22, goals: { 4: 13 }, reef: ['.......', '.......', '.o...o.', '.......', '...o...', '.o...o.', '.......'] },
  { name: 'Turtle Passage', seed: 694, kinds: 5, moves: 21, goals: { 3: 18, 0: 12 }, reef: ['##...##', '#.....#', '.......', '.......', '.......', '#.....#', '##...##'] },
  { name: 'Golden Current', seed: 309, kinds: 6, moves: 23, goals: { 5: 15, 1: 13 }, reef: ['#.....#', '.......', '..o.o..', '...o...', '..o.o..', '.......', '#.....#'] },
  { name: 'Jelly Garden', seed: 481, kinds: 6, moves: 22, goals: { 4: 16, 2: 13 }, reef: ['#.....#', '.......', '.o...o.', 'o.....o', '.o...o.', '.......', '#.....#'] },
  { name: 'Coral Crown', seed: 951, kinds: 6, moves: 21, goals: { 0: 17, 5: 15 }, reef: ['#.....#', '#..o..#', '.......', 'o.o.o.o', '.......', '#..o..#', '#.....#'] },
  { name: 'Midnight Lagoon', seed: 886, kinds: 6, moves: 21, goals: { 1: 17, 4: 15 }, reef: ['##...##', '#..o..#', '.o...o.', 'o..o..o', '.o...o.', '#..o..#', '##...##'] },
  { name: 'Moon Pearl Trench', seed: 297, kinds: 6, moves: 20, goals: { 2: 17, 3: 16 }, reef: ['#o...o#', '...o...', '.o...o.', 'o..o..o', '.o...o.', '...o...', '#.....#'] },
  { name: 'Heart of the Reef', seed: 724, kinds: 6, moves: 20, goals: { 5: 19, 0: 18 }, reef: ['#o...o#', 'o.....o', '..o.o..', 'o..o..o', '..o.o..', 'o.....o', '#o...o#'] },
];
