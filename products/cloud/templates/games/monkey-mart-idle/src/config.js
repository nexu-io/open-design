export const RULES = {
  speed: 5.8, carry: 6, reach: 0.96, workInterval: 0.26,
  checkoutInterval: 0.74, comboWindow: 5.4, maxQueue: 4,
  bounds: { x: 5.35, z: 5.4 }, spawn: { x: 0, z: 0.95 },
};

export const PALETTE = {
  ink: 0x263e35, cream: 0xffefc9, tileA: 0xffedca, tileB: 0xffdfad,
  base: 0x36755b, rim: 0x7ac184, wood: 0xbc7049, darkWood: 0x7e4739,
  leaf: 0x40ad6e, leafLight: 0x80ca58, teal: 0x2b9e80,
  coral: 0xea7157, gold: 0xffc348, white: 0xfff8e8,
  skin: 0xefb580, fur: 0x995a3b, darkFur: 0x603b36,
  customers: [0x8a76cc, 0x48babb, 0xf38982, 0x82ad65, 0xf0a749],
};

export const CROPS = {
  banana: { name: 'Bananas', color: 0xffce46, price: 5 },
  berry: { name: 'Strawberries', color: 0xf36570, price: 7 },
  orange: { name: 'Oranges', color: 0xff9f45, price: 8 },
  blueberry: { name: 'Blueberries', color: 0x8472cf, price: 9 },
};

export const ROWS = [-3.55, -0.45, 2.55].map(z => ({
  grove: { x: -3.65, z }, harvest: { x: -2.15, z },
  shelf: { x: 3.55, z }, stock: { x: 2.05, z },
}));
export const REGISTER = { fixture: { x: 0, z: 4.67 }, service: { x: 0, z: 3.42 } };
export const ENTRY = { x: 5.5, z: 5.15 };
export const STOCK_LIMIT = 6;

// Each arrival advances through the order pattern. Locked goods are skipped.
export const LEVELS = [
  { name: 'Corner Shop', sales: 4, time: 105, interval: 3.2, aisles: [['banana', 0]], orders: [0] },
  { name: 'Berry Patch', sales: 6, time: 110, interval: 3, aisles: [['banana', 0], ['berry', 13]], orders: [0, 1, 0, 1] },
  { name: 'Sunny Citrus', sales: 8, time: 112, interval: 2.7, aisles: [['banana', 0], ['orange', 14]], orders: [0, 1, 1, 0] },
  { name: 'Blue Hour', sales: 9, time: 115, interval: 2.5, aisles: [['blueberry', 0], ['banana', 19]], orders: [0, 0, 1, 1] },
  { name: 'Market Trio', sales: 10, time: 118, interval: 2.35, aisles: [['banana', 0], ['berry', 12], ['orange', 29]], orders: [0, 1, 0, 2, 1, 2] },
  { name: 'Island Picnic', sales: 11, time: 118, interval: 2.2, aisles: [['orange', 0], ['banana', 17], ['blueberry', 31]], orders: [0, 1, 2, 0, 2, 1] },
  { name: 'Berry Jubilee', sales: 12, time: 118, interval: 2.05, aisles: [['berry', 0], ['blueberry', 17], ['banana', 34]], orders: [0, 1, 1, 2, 0, 2] },
  { name: 'Lunch Rush', sales: 13, time: 115, interval: 1.9, aisles: [['banana', 0], ['orange', 14], ['berry', 30]], orders: [0, 2, 1, 0, 1, 2] },
  { name: 'Closing Bell', sales: 14, time: 115, interval: 1.75, aisles: [['blueberry', 0], ['orange', 20], ['berry', 38]], orders: [0, 2, 0, 1, 2, 1] },
  { name: 'Grand Bazaar', sales: 16, time: 115, interval: 1.6, aisles: [['banana', 0], ['blueberry', 14], ['orange', 35]], orders: [0, 2, 1, 2, 0, 1, 2] },
];
