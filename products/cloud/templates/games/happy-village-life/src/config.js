export const FRAME = { width: 390, height: 693.3333333333, maxStep: 0.05 };
export const ECONOMY = {
  comboWindow: 3.2,
  comboLimit: 5,
  comboPay: 2,
  speedPerRank: 0.74,
  maxRank: 2,
  walkSpeed: 175,
};

export const PALETTE = {
  ink: '#294735', cream: '#fff3cb', gold: '#ffda79', shadow: '#18392a',
  crop: '#af592c', berry: '#984268', pie: '#866032', jam: '#914e7e',
};

export const ITEMS = {
  crop: { name: 'Turnip', plural: 'Turnips', color: PALETTE.crop },
  berry: { name: 'Berry', plural: 'Berries', color: PALETTE.berry },
  pie: { name: 'Pie', plural: 'Pies', color: PALETTE.pie },
  jam: { name: 'Jam', plural: 'Jars', color: PALETTE.jam },
};

export const STATIONS = {
  garden: { name: 'Turnip patch', x: 106, y: 279, time: 3.1, output: 'crop', payout: 5, upgrade: 25 },
  orchard: { name: 'Berry grove', x: 284, y: 279, time: 4.2, output: 'berry', payout: 7, upgrade: 28 },
  bakery: { name: 'Bakery', x: 106, y: 457, time: 4.8, output: 'pie', payout: 12, input: 'crop', cost: 25, upgrade: 38 },
  pantry: { name: 'Jam kitchen', x: 284, y: 457, time: 5.7, output: 'jam', payout: 14, input: 'berry', cost: 32, upgrade: 42 },
};

export const NEIGHBORS = {
  mei: 'Auntie Mei', lin: 'Farmer Lin', bao: 'Uncle Bao', lan: 'Lan',
};

const order = (neighbor, reward, needs) => ({ neighbor, reward, needs });

export const LEVELS = [
  {
    name: 'A Fresh Start', seconds: 60, coins: 15, goal: 75, deliveries: 2, buildings: [],
    story: 'Auntie Mei is bringing supper. Harvest the first turnips and fill her basket.',
    orders: [order('mei', 24, { crop: 2 }), order('lin', 23, { berry: 2 })],
  },
  {
    name: 'Market Morning', seconds: 64, coins: 18, goal: 145, deliveries: 3, buildings: [],
    story: 'The market opens today. Keep both plots growing for the morning crowd.',
    orders: [order('lin', 28, { crop: 2, berry: 1 }), order('mei', 26, { berry: 3 }), order('bao', 34, { crop: 3, berry: 1 })],
  },
  {
    name: 'A Warm Oven', seconds: 68, coins: 18, goal: 205, deliveries: 3, buildings: ['bakery'],
    story: 'Buy the bakery with your purse, then bake a turnip pie for Uncle Bao.',
    orders: [order('mei', 27, { crop: 2 }), order('bao', 40, { pie: 1, berry: 1 }), order('lan', 44, { pie: 2 })],
  },
  {
    name: 'Berry Season', seconds: 72, coins: 22, goal: 330, deliveries: 4, buildings: ['pantry'],
    story: 'Lan is bottling summer. Open the jam kitchen and turn berries into preserves.',
    orders: [order('lin', 25, { berry: 2 }), order('lan', 40, { jam: 1, crop: 1 }), order('mei', 36, { jam: 1, berry: 1 }), order('bao', 45, { jam: 2 })],
  },
  {
    name: 'Baskets for Two', seconds: 73, coins: 28, goal: 390, deliveries: 4, buildings: ['bakery', 'pantry'],
    story: 'The neighbors are sharing baskets. Stock both workshops for mixed orders.',
    orders: [order('mei', 34, { crop: 2, berry: 2 }), order('bao', 49, { pie: 2 }), order('lan', 52, { jam: 2, crop: 1 }), order('lin', 56, { pie: 1, jam: 1, berry: 1 })],
  },
  {
    name: 'Picnic by the Pond', seconds: 74, coins: 32, goal: 515, deliveries: 5, buildings: ['bakery', 'pantry'],
    story: 'Pack the picnic baskets. Upgrade stations to grow and cook faster.',
    orders: [order('lin', 35, { berry: 3 }), order('bao', 45, { pie: 2 }), order('mei', 46, { jam: 1, crop: 2 }), order('lan', 58, { pie: 1, jam: 1, berry: 2 }), order('bao', 62, { pie: 2, jam: 1 })],
  },
  {
    name: 'Lantern Night', seconds: 75, coins: 30, goal: 650, deliveries: 5, buildings: ['bakery', 'pantry'],
    story: 'The lanterns are going up. Harvest in quick succession to earn extra coins.',
    orders: [order('lan', 39, { jam: 1, berry: 1 }), order('mei', 44, { crop: 3, berry: 2 }), order('bao', 61, { pie: 2, jam: 1 }), order('lin', 58, { jam: 2, berry: 2 }), order('lan', 68, { pie: 2, jam: 2 })],
  },
  {
    name: 'Harvest Banquet', seconds: 77, coins: 32, goal: 810, deliveries: 6, buildings: ['bakery', 'pantry'],
    story: 'The banquet needs a steady oven and a full pantry. Keep both running.',
    orders: [order('mei', 38, { crop: 3, berry: 2 }), order('bao', 52, { pie: 2, crop: 1 }), order('lin', 52, { jam: 2, berry: 1 }), order('lan', 57, { pie: 1, jam: 2 }), order('mei', 65, { pie: 2, jam: 1, crop: 2 }), order('bao', 72, { pie: 2, jam: 2 })],
  },
  {
    name: 'The Visiting Fair', seconds: 90, coins: 35, goal: 1020, deliveries: 6, buildings: ['bakery', 'pantry'],
    story: 'Visitors are arriving from across the valley. Start the next basket early.',
    orders: [order('lin', 53, { jam: 2, berry: 2 }), order('bao', 58, { pie: 2, crop: 2 }), order('mei', 62, { pie: 1, jam: 2, berry: 1 }), order('lan', 63, { pie: 2, jam: 1, crop: 1 }), order('lin', 72, { pie: 1, jam: 3 }), order('bao', 79, { pie: 3, jam: 2 })],
  },
  {
    name: 'Founders’ Festival', seconds: 97, coins: 38, goal: 1180, deliveries: 7, buildings: ['bakery', 'pantry'],
    story: 'Everyone is coming to Wang’s festival. Keep the gardens and kitchens working together.',
    orders: [order('mei', 47, { crop: 3, berry: 3 }), order('lan', 60, { jam: 2, berry: 1 }), order('bao', 60, { pie: 2, crop: 1 }), order('lin', 67, { pie: 1, jam: 2, berry: 2 }), order('mei', 68, { pie: 2, jam: 1, crop: 2 }), order('lan', 77, { pie: 2, jam: 2 }), order('bao', 86, { pie: 3, jam: 3 })],
  },
];
