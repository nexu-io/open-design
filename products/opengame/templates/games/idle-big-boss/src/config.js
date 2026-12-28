export const PALETTE = {
  ink: '#161620',
  cream: '#fff0d1',
  gold: '#ffc971',
  amber: '#ff954f',
  mint: '#99f3ca',
  dusk: '#211b2c',
};

export const ECONOMY = {
  upgradeGrowth: 1.63,
  saleGrowth: 0.74,
  maxRank: 8,
  comboWindow: 4,
  maxCombo: 5,
  comboBonus: 0.12,
  boostEvery: 3,
  boostFactor: 1.15,
  maxStep: 0.05,
};

// Each shop defines its opening cost, base sale, manager fee, and cycle length.
export const SHOPS = {
  coffee: { name: 'Coffee Cart', icon: 'cup', color: '#ffad69', shade: '#a54836', cost: 0, sale: 15, hire: 36, time: 1.35 },
  bakery: { name: 'Corner Bakery', icon: 'bread', color: '#f18c91', shade: '#943f56', cost: 55, sale: 35, hire: 106, time: 2.45 },
  flowers: { name: 'Flower Market', icon: 'flower', color: '#a8dfa4', shade: '#38745c', cost: 92, sale: 57, hire: 165, time: 3.05 },
  diner: { name: 'Rooftop Diner', icon: 'plate', color: '#8edbd4', shade: '#326d7a', cost: 155, sale: 88, hire: 242, time: 3.75 },
  records: { name: 'Record Store', icon: 'record', color: '#c6a4fb', shade: '#62498f', cost: 74, sale: 46, hire: 133, time: 2.6 },
  arcade: { name: 'Neon Arcade', icon: 'joystick', color: '#f9b2d6', shade: '#9d4b83', cost: 115, sale: 75, hire: 201, time: 3.35 },
  cinema: { name: 'Picture House', icon: 'film', color: '#f8ce83', shade: '#99603b', cost: 168, sale: 103, hire: 265, time: 4.1 },
  hotel: { name: 'Grand Hotel', icon: 'hotel', color: '#94bdf9', shade: '#465e9c', cost: 225, sale: 142, hire: 345, time: 4.6 },
  studio: { name: 'Broadcast Studio', icon: 'signal', color: '#f5aa9a', shade: '#995449', cost: 254, sale: 170, hire: 378, time: 4.9 },
  tower: { name: 'Big Boss Tower', icon: 'tower', color: '#8ce7cb', shade: '#357e73', cost: 310, sale: 220, hire: 472, time: 5.5 },
};

// Scale is the district's currency unit. Goal and seed cash are expressed in that unit.
export const LEVELS = [
  { name: 'Market Lane', scale: 1, seed: 45, goal: 680, rush: 75, speed: 1, palette: '#c86b47', shops: ['coffee', 'bakery', 'flowers', 'diner'] },
  { name: 'Old Town', scale: 5, seed: 49, goal: 940, rush: 78, speed: 1, palette: '#ce735e', shops: ['coffee', 'bakery', 'records', 'cinema'] },
  { name: 'Harbor Walk', scale: 24, seed: 53, goal: 1260, rush: 82, speed: .96, palette: '#769d9c', shops: ['coffee', 'flowers', 'diner', 'hotel'] },
  { name: 'Neon Quarter', scale: 115, seed: 59, goal: 1570, rush: 86, speed: 1.03, palette: '#a182c0', shops: ['coffee', 'records', 'arcade', 'cinema'] },
  { name: 'Garden Mile', scale: 650, seed: 64, goal: 1920, rush: 90, speed: 1.05, palette: '#86a86c', shops: ['coffee', 'flowers', 'diner', 'hotel'] },
  { name: 'Sunset Strip', scale: 3200, seed: 72, goal: 2300, rush: 94, speed: 1.08, palette: '#d17872', shops: ['coffee', 'records', 'cinema', 'studio'] },
  { name: 'Skyline Row', scale: 16000, seed: 78, goal: 2750, rush: 98, speed: 1.1, palette: '#8899d6', shops: ['coffee', 'arcade', 'hotel', 'tower'] },
  { name: 'Capital Square', scale: 80000, seed: 85, goal: 3240, rush: 102, speed: 1.12, palette: '#d2a763', shops: ['coffee', 'diner', 'studio', 'tower'] },
  { name: 'Platinum Bay', scale: 220000, seed: 92, goal: 3810, rush: 106, speed: 1.15, palette: '#83b0bb', shops: ['coffee', 'cinema', 'hotel', 'tower'] },
  { name: 'Billionaire Mile', scale: 500000, seed: 100, goal: 4500, rush: 110, speed: 1.18, palette: '#e2b76c', shops: ['coffee', 'hotel', 'studio', 'tower'] },
];

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export function money(value) {
  return '$' + (value >= 10000 ? compact : whole).format(value);
}
