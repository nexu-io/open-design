export const WIDTH = 1280;
export const HEIGHT = 720;
export const STORAGE_SLOT = 'dream-kitchen-chef.v2';

export const RULES = {
  maxFrame: 0.05,
  comboWindow: 8,
  fastService: 0.62,
  maxComboTip: 24,
  guestSeats: 3,
  baseBurnTime: 7,
};

export const THEMES = [
  { name: 'Tuscan Terrace', region: 'Italy', wall: '#24473e', shade: '#101f21', tile: '#31584a', trim: '#d79e61', light: '#ffc67e', menu: ['steak', 'tomato', 'polenta'] },
  { name: 'Kyoto Lanterns', region: 'Japan', wall: '#503249', shade: '#21182c', tile: '#613c4e', trim: '#e39e94', light: '#ffab9d', menu: ['salmon', 'skewer', 'rice'] },
  { name: 'Oaxaca Sunset', region: 'Mexico', wall: '#31536a', shade: '#142637', tile: '#386476', trim: '#ebaa65', light: '#ffc479', menu: ['taco', 'corn', 'pepper'] },
];

export const RECIPES = {
  steak:   { name: 'Herb steak',   raw: 'Steak',    time: 2.7, pay: 22, color: '#a84737', light: '#f38663', dark: '#68291f' },
  tomato:  { name: 'Roast tomato', raw: 'Tomato',   time: 1.7, pay: 16, color: '#c84934', light: '#ff8264', dark: '#84201f' },
  polenta: { name: 'Gold polenta', raw: 'Polenta',  time: 2.2, pay: 19, color: '#db982e', light: '#ffdc78', dark: '#95511a' },
  salmon:  { name: 'Miso salmon',  raw: 'Salmon',   time: 2.7, pay: 23, color: '#e26f58', light: '#ffaf88', dark: '#913c33' },
  skewer:  { name: 'Yakitori',     raw: 'Chicken',  time: 2.3, pay: 21, color: '#c4733e', light: '#ffbd70', dark: '#823d26' },
  rice:    { name: 'Yaki onigiri', raw: 'Rice',     time: 1.8, pay: 17, color: '#ded2a6', light: '#fff3c7', dark: '#967549' },
  taco:    { name: 'Carnitas taco',raw: 'Tortilla', time: 2.5, pay: 24, color: '#d99638', light: '#ffd77c', dark: '#8d5427' },
  corn:    { name: 'Street corn',  raw: 'Corn',     time: 2.1, pay: 20, color: '#e9ac35', light: '#ffdf72', dark: '#a36422' },
  pepper:  { name: 'Charred chile',raw: 'Chile',    time: 1.8, pay: 18, color: '#75a44e', light: '#d0df77', dark: '#3d672e' },
};

// Orders use the zero-based recipe positions in their kitchen's menu.
export const STAGES = [
  { name: 'First Seating',     theme: 0, gap: 4.8, patience: 23, misses: 3, orders: [[0], [1], [0], [1], [0]] },
  { name: 'Market Lunch',      theme: 0, gap: 3.9, patience: 22, misses: 3, orders: [[2], [1], [0], [2], [0,1], [1]] },
  { name: 'Terrace Rush',      theme: 0, gap: 3.2, patience: 20, misses: 3, orders: [[0], [1,2], [2], [0,1], [1], [2,0], [0]] },
  { name: 'Lantern Seating',   theme: 1, gap: 3.7, patience: 21, misses: 3, orders: [[0], [2], [1], [0,2], [1], [2,1], [0]] },
  { name: 'Kyoto Night Market',theme: 1, gap: 3.1, patience: 20, misses: 3, orders: [[1], [0,2], [2], [1,0], [1,1], [2], [2,0], [0]] },
  { name: 'Last Train',        theme: 1, gap: 2.8, patience: 18, misses: 3, orders: [[2,1], [0], [0,2], [1,0], [2], [1,1], [2,0], [1], [0,2]] },
  { name: 'Plaza Opening',     theme: 2, gap: 3.2, patience: 20, misses: 3, orders: [[0], [1], [2,0], [1,2], [0], [0,1], [2], [1,1]] },
  { name: 'Festival Dinner',   theme: 2, gap: 2.65, patience: 18, misses: 3, orders: [[2,1], [0,0], [1], [2,0], [1,2], [0], [1,1], [2,0], [2], [0,1]] },
  { name: 'Chef’s Table',      theme: 2, gap: 2.4, patience: 17, misses: 2, orders: [[0,2], [1,1], [2,0], [0,1,2], [2], [1,0], [2,2], [0,1], [1,2,0], [0,0], [2,1], [1,0]] },
];

export const UPGRADES = {
  grill: { name: 'Grill burners', costs: [90, 240], notes: ['Cook 18% faster', 'Cook 32% faster'] },
  pass: { name: 'Plating rack', costs: [110, 260], notes: ['Hold 3 plates', 'Hold 4 plates'] },
  warmer: { name: 'Heat control', costs: [75, 190], notes: ['2 extra seconds before burning', '4 extra seconds before burning'] },
};

export const LAYOUT = {
  guests: [96, 512, 928].map(x => ({ x, y: 155, w: 256, h: 143 })),
  grill: [88, 316].map(x => ({ x, y: 385, w: 214, h: 134 })),
  pass: [609, 761, 913, 1065].map(x => ({ x, y: 385, w: 135, h: 134 })),
  ingredients: [88, 300, 512].map(x => ({ x, y: 573, w: 198, h: 103 })),
};
