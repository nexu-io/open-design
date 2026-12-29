export const SIZE = { width: 390, height: 694 };
export const PALETTE = {
  ink: '#172d29', pine: '#102923', jade: '#2b6451', mint: '#a8d6ad',
  cream: '#fff2d7', gold: '#f6c97b', orange: '#ff8055', red: '#e85c48',
};

export const INGREDIENTS = {
  tomato: { label: 'Tomato', tint: '#ec624b' },
  basil: { label: 'Basil', tint: '#86bd66' },
  dough: { label: 'Dough', tint: '#e6b879' },
  cheese: { label: 'Cheese', tint: '#ffda78' },
};

export const STATIONS = { skillet: 'Skillet', oven: 'Oven' };
export const RECIPES = {
  a: { name: 'Tomato Basil', items: ['tomato', 'basil'], station: 'skillet', seconds: 1.6 },
  b: { name: 'Cheese Flatbread', items: ['dough', 'cheese'], station: 'oven', seconds: 2.3 },
  c: { name: 'Caprese Melt', items: ['tomato', 'cheese'], station: 'skillet', seconds: 1.9 },
  d: { name: 'Garden Flatbread', items: ['dough', 'tomato', 'basil'], station: 'oven', seconds: 2.5 },
  e: { name: 'Margherita', items: ['dough', 'tomato', 'cheese'], station: 'oven', seconds: 2.7 },
  f: { name: 'House Special', items: ['dough', 'tomato', 'basil', 'cheese'], station: 'oven', seconds: 3 },
};

export const MODES = {
  service: { label: 'Standard', patience: 1, burn: 1, lives: 0 },
  relaxed: { label: 'Relaxed', patience: 1.7, burn: 1.6, lives: 1 },
};

// Arrivals are spaced in seconds. Orders wait offscreen when the counter is full.
export const LEVELS = [
  { name: 'Soft Opening', orders: 'aaba', goal: 3, seats: 1, open: 1, gap: 3, patience: 32, burn: 12 },
  { name: 'Lunch for Two', orders: 'ababba', goal: 5, seats: 2, open: 2, gap: 5, patience: 28, burn: 11 },
  { name: 'Market Morning', orders: 'cabacba', goal: 5, seats: 2, open: 2, gap: 5, patience: 26, burn: 10 },
  { name: 'Garden Party', orders: 'adacbdab', goal: 6, seats: 2, open: 2, gap: 4.5, patience: 25, burn: 9 },
  { name: 'Terrace Service', orders: 'bcdabdcca', goal: 7, seats: 3, open: 2, gap: 4.5, patience: 24, burn: 9 },
  { name: 'Friday Regulars', orders: 'eacebdeabc', goal: 8, seats: 3, open: 2, gap: 4, patience: 23, burn: 8 },
  { name: 'Dinner Rush', orders: 'cedabecdeda', goal: 9, seats: 3, open: 3, gap: 4, patience: 22, burn: 8 },
  { name: 'Chef’s Tasting', orders: 'fcaebfdacfed', goal: 10, seats: 3, open: 3, gap: 3.8, patience: 21, burn: 7 },
  { name: 'The Critics’ Table', orders: 'dfceafbdcefba', goal: 11, seats: 3, open: 3, gap: 3.5, patience: 20, burn: 7 },
  { name: 'Golden Service', orders: 'facefbdafcdefa', goal: 12, seats: 3, open: 3, gap: 3, patience: 19, burn: 6 },
];

export const SLOTS = {
  guests: [14, 136, 258].map(x => ({ x, y: 140, w: 118, h: 169 })),
  stations: [{ x: 14, y: 356, w: 176, h: 134 }, { x: 200, y: 356, w: 176, h: 134 }],
  pantry: [14, 106, 198, 290].map(x => ({ x, y: 548, w: 86, h: 91 })),
  clear: { x: 303, y: 506, w: 73, h: 40 },
};
