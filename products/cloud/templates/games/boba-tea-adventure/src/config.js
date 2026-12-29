export const WIDTH = 1280;
export const HEIGHT = 720;
export const MAX_MISSES = 3;
export const MAX_QUEUE = 5;
export const MAX_DT = 0.05;

export const INGREDIENTS = {
  milk:   { label: 'Milk tea', short: 'Milk tea', kind: 'base', light: '#ffe3a7', color: '#be7249' },
  matcha: { label: 'Matcha', short: 'Matcha', kind: 'base', light: '#d9ec9a', color: '#659f5f' },
  taro:   { label: 'Taro', short: 'Taro', kind: 'base', light: '#f1ceff', color: '#a580cf' },
  pearls: { label: 'Boba pearls', short: 'Pearls', kind: 'topping', light: '#d59a72', color: '#58364d' },
  jelly:  { label: 'Peach jelly', short: 'Jelly', kind: 'topping', light: '#fff1a7', color: '#f99669' },
  foam:   { label: 'Cream cap', short: 'Cream', kind: 'topping', light: '#fff6df', color: '#f1bd93' },
};

export const RECIPES = [
  { name: 'Brown Sugar', parts: ['milk', 'pearls'] },
  { name: 'Peach Milk Tea', parts: ['milk', 'jelly'] },
  { name: 'Matcha Boba', parts: ['matcha', 'pearls'] },
  { name: 'Cloud Matcha', parts: ['matcha', 'foam'] },
  { name: 'Taro Moon', parts: ['taro', 'pearls'] },
  { name: 'Peach Cloud', parts: ['milk', 'jelly', 'foam'] },
  { name: 'Ube Velvet', parts: ['taro', 'foam', 'pearls'] },
  { name: 'Garden Special', parts: ['matcha', 'jelly', 'pearls'] },
  { name: 'Festival Boba', parts: ['taro', 'pearls', 'jelly', 'foam'] },
];

export const PALETTES = {
  dawn: { sky: '#e9ae72', horizon: '#ffe5af', hill: '#809d78', deep: '#204941', glow: '#ffae71' },
  grove: { sky: '#a6cd9a', horizon: '#f4e6a2', hill: '#648a70', deep: '#1d4840', glow: '#d7d981' },
  dusk: { sky: '#c87e86', horizon: '#ffc59b', hill: '#8a7382', deep: '#392d48', glow: '#f3a284' },
  night: { sky: '#494878', horizon: '#a57ba0', hill: '#656389', deep: '#282742', glow: '#f6c483' },
};

export const LEVELS = [
  { name: 'Soft Opening', palette: 'dawn', seconds: 67, patience: 26, interval: 12, slots: 1, orders: [0, 0, 0, 0] },
  { name: 'Peach Parade', palette: 'dawn', seconds: 70, patience: 24, interval: 9, slots: 2, orders: [1, 0, 1, 0, 1] },
  { name: 'Matcha Lane', palette: 'grove', seconds: 74, patience: 23, interval: 8, slots: 2, orders: [2, 1, 2, 0, 2, 1] },
  { name: 'Cloud Garden', palette: 'grove', seconds: 75, patience: 22, interval: 7, slots: 2, orders: [3, 2, 1, 3, 0, 3] },
  { name: 'Taro Twilight', palette: 'dusk', seconds: 80, patience: 22, interval: 6, slots: 3, orders: [4, 2, 4, 3, 1, 4, 2] },
  { name: 'Peach Hour', palette: 'dusk', seconds: 83, patience: 21, interval: 5.5, slots: 3, orders: [5, 4, 5, 3, 1, 2, 5, 4] },
  { name: 'Velvet Night', palette: 'night', seconds: 85, patience: 20, interval: 5, slots: 3, orders: [6, 3, 4, 5, 6, 2, 6, 1] },
  { name: 'Lantern Garden', palette: 'night', seconds: 88, patience: 19, interval: 4.5, slots: 3, orders: [7, 6, 2, 7, 5, 4, 7, 3, 6] },
  { name: 'Festival Rush', palette: 'dusk', seconds: 93, patience: 18, interval: 4, slots: 3, orders: [8, 6, 7, 8, 5, 2, 6, 8, 3, 7] },
  { name: 'Midnight Finale', palette: 'night', seconds: 94, patience: 17, interval: 3.5, slots: 3, orders: [8, 7, 6, 5, 8, 4, 7, 3, 8, 6, 7, 8] },
];

export const STATIONS = [
  { id: 'milk', x: 115, y: 530 },
  { id: 'matcha', x: 265, y: 496 },
  { id: 'taro', x: 415, y: 523 },
  { id: 'pearls', x: 565, y: 484 },
  { id: 'jelly', x: 715, y: 511 },
  { id: 'foam', x: 865, y: 478 },
  { id: 'rinse', x: 1015, y: 510 },
  { id: 'serve', x: 1165, y: 475 },
];

export function availableAt(level) {
  return new Set(LEVELS.slice(0, level + 1).flatMap(stage =>
    stage.orders.flatMap(recipe => RECIPES[recipe].parts)));
}
