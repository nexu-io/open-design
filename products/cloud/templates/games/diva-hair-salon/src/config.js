export const PALETTE = {
  cocoa: { label: 'Cocoa', shades: ['#2e1429', '#784049', '#dc8a73'] },
  cherry: { label: 'Cherry', shades: ['#4a1029', '#ac3254', '#ff8e9d'] },
  honey: { label: 'Honey', shades: ['#69351f', '#cb863e', '#ffdf92'] },
  plum: { label: 'Plum', shades: ['#271433', '#783d8d', '#d88de5'] },
  teal: { label: 'Teal', shades: ['#102839', '#207581', '#8ce0cf'] },
  silver: { label: 'Silver', shades: ['#352e53', '#817eab', '#e2dcff'] },
};

export const SERVICES = [
  { id: 'wash', label: 'Wash', options: [['rinse', 'Rinse']], color: '#9ff2e9' },
  { id: 'cut', label: 'Cut', options: [['bob', 'Bob'], ['layered', 'Layers'], ['long', 'Long trim']], color: '#ffbd97' },
  { id: 'color', label: 'Color', options: Object.entries(PALETTE).map(([id, entry]) => [id, entry.label]), color: '#ff9cca' },
  { id: 'style', label: 'Style', options: [['sleek', 'Sleek'], ['waves', 'Waves'], ['curls', 'Curls']], color: '#ffe3a3' },
];

export const CLIENTS = {
  aria: { name: 'Aria Vale', skin: ['#ffe0c7', '#e6a181', '#a55761'], eyes: '#629485', cape: '#653a72', base: 'cocoa' },
  noa: { name: 'Noa Reyes', skin: ['#eab58b', '#bc765a', '#7d404b'], eyes: '#a58254', cape: '#256b75', base: 'cherry' },
  imani: { name: 'Imani Laurent', skin: ['#c98b6f', '#935046', '#553044'], eyes: '#c49463', cape: '#76425d', base: 'cocoa' },
  luna: { name: 'Luna Park', skin: ['#ffdcba', '#d99179', '#9e5361'], eyes: '#8670a7', cape: '#315775', base: 'plum' },
};

const order = (client, cut, color, style, coverage) => ({ client, wash: 'rinse', cut, color, style, coverage });

// Coverage is the number of sections to treat at each station for this order.
export const LEVELS = [
  { name: 'First Appointment', seconds: 75, orders: [order('aria', 'layered', 'cherry', 'waves', [3, 3, 3, 3])] },
  { name: 'Golden Hour', seconds: 68, orders: [order('noa', 'bob', 'honey', 'sleek', [4, 4, 4, 4])] },
  { name: 'After Hours', seconds: 63, orders: [order('imani', 'long', 'plum', 'curls', [4, 4, 5, 5])] },
  { name: 'Double Booking', seconds: 108, orders: [order('luna', 'layered', 'teal', 'waves', [4, 5, 5, 5]), order('aria', 'bob', 'silver', 'sleek', [4, 5, 5, 5])] },
  { name: 'Runway Prep', seconds: 99, orders: [order('imani', 'layered', 'honey', 'curls', [5, 5, 6, 5]), order('noa', 'long', 'cherry', 'waves', [5, 5, 6, 6])] },
  { name: 'Press Night', seconds: 92, orders: [order('luna', 'bob', 'plum', 'sleek', [5, 6, 6, 5]), order('imani', 'long', 'teal', 'curls', [5, 6, 6, 6])] },
  { name: 'Editorial Rush', seconds: 127, orders: [order('aria', 'long', 'silver', 'sleek', [5, 5, 6, 6]), order('noa', 'bob', 'cherry', 'curls', [5, 6, 6, 6]), order('luna', 'layered', 'honey', 'waves', [6, 6, 6, 6])] },
  { name: 'Velvet Rope', seconds: 117, orders: [order('imani', 'bob', 'teal', 'waves', [6, 6, 6, 6]), order('aria', 'layered', 'plum', 'sleek', [6, 6, 6, 6]), order('noa', 'long', 'silver', 'curls', [6, 6, 6, 6])] },
  { name: 'Premiere Night', seconds: 107, orderedServices: ['cut'], orders: [order('luna', 'long', 'cherry', 'curls', [6, 7, 6, 6]), order('imani', 'layered', 'honey', 'waves', [6, 7, 7, 6]), order('aria', 'bob', 'teal', 'sleek', [6, 7, 7, 6])] },
  { name: 'The Skyline Gala', seconds: 98, orderedServices: ['cut', 'style'], orders: [order('noa', 'layered', 'silver', 'waves', [6, 7, 7, 7]), order('luna', 'bob', 'plum', 'curls', [7, 7, 7, 7]), order('imani', 'long', 'cherry', 'sleek', [7, 7, 7, 7])] },
];

export const SECTIONS = [[-110, -106], [0, -155], [110, -106], [140, -17], [121, 65], [-121, 65], [-140, -17]];
export const TARGET_ORDER = [1, 0, 2, 6, 3, 5, 4];
export const MIRRORED_TARGET_ORDER = [1, 2, 0, 3, 6, 4, 5];
export const PRECISION_ORDER = [5, 6, 0, 1, 2, 3, 4];
export const POINTS_PER_SECTION = 100;
export const BAD_TOOL_COST = 4;
export const COMBO_WINDOW = 2.8;
export const MAX_DT = 0.05;
