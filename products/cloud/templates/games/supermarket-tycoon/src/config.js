export const PALETTE = {
  ink: 0x17453d,
  mint: 0x65d2ad,
  cream: 0xfff1d5,
  coral: 0xf87a61,
  brass: 0xffc45e,
  tile: [0xffe7be, 0xfff3d9],
  clothes: [0xe67664, 0x6599bd, 0x9785be, 0xe6ad53, 0x6ba88c]
};

export const DEPARTMENTS = [
  { name: 'Produce', x: -2.35, z: -1.8, color: 0x85c267, goods: [0xe86547, 0x97c64a, 0xf8b249], price: 12, cost: 0 },
  { name: 'Bakery', x: 2.35, z: -1.8, color: 0xf4ae67, goods: [0xecac59, 0xbf7740, 0xffd17d], price: 18, cost: 45 },
  { name: 'Dairy', x: -2.35, z: 0.35, color: 0x80bdda, goods: [0xe8f5fc, 0x78bde3, 0xfaf4d2], price: 24, cost: 85 },
  { name: 'Pantry', x: 2.35, z: 0.35, color: 0xdf9bbf, goods: [0xe393b5, 0xc47cb6, 0xf2c76a], price: 32, cost: 130 }
];

export const FLOOR = {
  entry: { x: -0.55, z: 3.85 }, checkout: { x: 2.65, z: 2.26 },
  receiving: { x: -2.8, z: 2.37 }, queue: { x: 1.45, z: 1.85 }
};

export const RULES = {
  capacity: 8, delivery: 4, stockCooldown: 0.32, scan: 0.7,
  staffCosts: [65, 115], stockInterval: 3.8, cashierInterval: 1.38,
  comboWindow: 4.5, maxShoppers: 16, surgeDuration: 9
};

export const LEVELS = [
  { name: 'First Opening', time: 48, goal: 84, pace: 2.55, open: 1, expand: 1, wallet: 28, patience: 14, surge: 29 },
  { name: 'The Bread Run', time: 52, goal: 180, pace: 2.32, open: 1, expand: 2, wallet: 48, patience: 13, surge: 27 },
  { name: 'Morning Rush', time: 55, goal: 250, pace: 2.13, open: 2, expand: 2, wallet: 52, patience: 12, surge: 22 },
  { name: 'Cold Aisles', time: 57, goal: 345, pace: 2.0, open: 2, expand: 3, wallet: 85, patience: 12, surge: 33 },
  { name: 'Lunch Crowd', time: 58, goal: 440, pace: 1.84, open: 3, expand: 3, wallet: 65, patience: 11, surge: 23 },
  { name: 'Pantry Expansion', time: 62, goal: 550, pace: 1.75, open: 3, expand: 4, wallet: 125, patience: 11, surge: 37 },
  { name: 'Double Shift', time: 64, goal: 680, pace: 1.61, open: 3, expand: 4, wallet: 138, patience: 10, surge: 22 },
  { name: 'Weekend Market', time: 65, goal: 800, pace: 1.49, open: 4, expand: 4, wallet: 75, patience: 10, surge: 26 },
  { name: 'Holiday Rush', time: 67, goal: 960, pace: 1.36, open: 4, expand: 4, wallet: 115, patience: 9, surge: 32 },
  { name: 'Flagship Day', time: 72, goal: 1150, pace: 1.24, open: 4, expand: 4, wallet: 180, patience: 8, surge: 24 }
];
