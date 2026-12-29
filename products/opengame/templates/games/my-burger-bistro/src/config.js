export const FLOOR = { x: 4.85, minZ: -2.6, maxZ: 4.65 };
export const STATIONS = {
  grill: { x: -3.05, z: -1.38, radius: 1.04, label: 'Grill', color: '#ffb65d' },
  serve: { x: 1.65, z: -1.38, radius: 1.17, label: 'Serve', color: '#83e6c6' },
  cash: { x: 3.53, z: .53, radius: .95, label: 'Till', color: '#ffe084' },
  upgrade: { x: -3.05, z: 3.03, radius: 1.04, label: 'Upgrades', color: '#f7aad4' },
};
export const UPGRADES = [
  { title: 'Hire a runner', short: 'Hire runner', cost: 28 },
  { title: 'Open a second counter', short: 'Add counter', cost: 48 },
  { title: 'Open the booth', short: 'Add seating', cost: 65 },
];
export const LEVELS = [
  { name: 'Soft Opening', orders: 4, seconds: 67, interval: 4.5, patience: 28, sizes: [1, 1, 1, 2], misses: 4, upgrades: 0 },
  { name: 'Lunch Crowd', orders: 6, seconds: 76, interval: 4.2, patience: 26, sizes: [1, 2, 1, 2], misses: 4, upgrades: 0 },
  { name: 'Double Stack', orders: 7, seconds: 82, interval: 4.1, patience: 25, sizes: [2, 1, 2, 2], misses: 4, upgrades: 0 },
  { name: 'Extra Hands', orders: 8, seconds: 88, interval: 3.8, patience: 25, sizes: [1, 2, 2, 1, 3], misses: 4, upgrades: 1 },
  { name: 'After School', orders: 9, seconds: 94, interval: 3.5, patience: 24, sizes: [2, 1, 3, 2], misses: 4, upgrades: 1 },
  { name: 'Counter Rush', orders: 10, seconds: 98, interval: 3.3, patience: 23, sizes: [2, 2, 3, 1], misses: 4, upgrades: 2 },
  { name: 'Friday Night', orders: 12, seconds: 104, interval: 3.05, patience: 23, sizes: [1, 3, 2, 3], misses: 4, upgrades: 2 },
  { name: 'Booth Booked', orders: 13, seconds: 110, interval: 2.85, patience: 22, sizes: [2, 3, 1, 3, 2], misses: 4, upgrades: 3 },
  { name: 'Block Party', orders: 15, seconds: 116, interval: 2.6, patience: 21, sizes: [3, 2, 2, 3], misses: 4, upgrades: 3 },
  { name: 'Full House', orders: 17, seconds: 120, interval: 2.35, patience: 20, sizes: [2, 3, 3, 2, 3], misses: 4, upgrades: 3 },
];
export const RULES = { speed: 4.55, cook: 1.52, stock: 6, carry: 6, price: 12, comboWindow: 6.5, queue: 4 };
export const ART = {
  burgundy: '#7f3040', tomato: '#eb5c45', coral: '#ff846a', teal: '#3a9f92',
  mint: '#92dcca', cream: '#fff0cb', caramel: '#b86a40', gold: '#ffc45f',
  coffee: '#563038', metal: '#a0b1ac', ink: '#272c32',
  skins: ['#cc815b', '#854a37', '#f3b890', '#b4694c'],
  shirts: ['#8f88cf', '#5db391', '#e3a641', '#d66687', '#6f9cce', '#d5754c'],
};
