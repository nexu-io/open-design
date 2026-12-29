export const PALETTE = {
  ink: '#100e20', violet: '#2c1d47', gold: '#ffd878', lightGold: '#fff4be',
  bronze: '#a95724', lilac: '#ae8bff', mint: '#79efbe', coral: '#ff929e'
};

export const RULES = { maxStep: 0.05, maxStakes: 3, resale: 0.75 };
export const LEVELS = [
  { name: 'Night Market', story: 'You have pocket change and a spot at the night market.', cash: 120, goal: 500, days: 9, scale: 1, space: 18, swing: 0.03, fee: 0 },
  { name: 'Rain Check', story: 'A week of rain cleared the stalls. Stock is going cheap.', cash: 500, goal: 2400, days: 10, scale: 4, space: 20, swing: 0.06, fee: 0 },
  { name: 'Collector Rush', story: 'Collectors are crossing town to chase rare finds.', cash: 2400, goal: 12500, days: 11, scale: 19, space: 23, swing: 0.08, fee: 0.01 },
  { name: 'Harbor Run', story: 'The docks are open. Every delivery reshuffles the market.', cash: 12500, goal: 72000, days: 12, scale: 95, space: 25, swing: 0.10, fee: 0.02 },
  { name: 'Festival Week', story: 'Three days of celebrations can turn leftovers into gold.', cash: 72000, goal: 450000, days: 13, scale: 540, space: 27, swing: 0.12, fee: 0.03 },
  { name: 'Signal Boost', story: 'A new broadcast network has put small brands on the map.', cash: 450000, goal: 3000000, days: 14, scale: 3300, space: 29, swing: 0.14, fee: 0.03 },
  { name: 'After the Boom', story: 'The bubble burst. Buyers with cash have the upper hand.', cash: 3000000, goal: 22000000, days: 15, scale: 21500, space: 32, swing: 0.16, fee: 0.04 },
  { name: 'Century Club', story: 'One final market. Make the deal that puts you at 100 million.', cash: 22000000, goal: 100000000, days: 15, scale: 160000, space: 34, swing: 0.18, fee: 0.05 }
];

export const GOODS = [
  { name: 'Bubble Tea', base: 24, icon: 'tea', color: '#ffa8bd', curve: [0.52, 0.7, 1.44, 1.88, 0.92, 0.66, 1.12] },
  { name: 'Arcade Chips', base: 48, icon: 'chip', color: '#ad94ff', curve: [1.23, 0.57, 0.8, 1.16, 1.83, 0.91, 0.68] },
  { name: 'Street Kicks', base: 78, icon: 'shoe', color: '#84e8c7', curve: [0.95, 1.38, 0.53, 0.67, 1.06, 1.95, 1.25] },
  { name: 'Moon Vinyl', base: 140, icon: 'vinyl', color: '#ffcc78', curve: [1.62, 1.07, 0.85, 0.56, 0.81, 1.35, 1.93] }
];

export const BUSINESSES = [
  { name: 'Night Café', icon: 'tea', color: '#ffa8bd', cost: 105, yield: 0.22, industry: 'Food & drink' },
  { name: 'Pixel Arcade', icon: 'chip', color: '#ad94ff', cost: 260, yield: 0.25, industry: 'Entertainment' },
  { name: 'Cargo Works', icon: 'cargo', color: '#84e8c7', cost: 560, yield: 0.29, industry: 'Logistics' }
];

export const money = value => {
  if (value < 1000) return '¥' + value.toLocaleString('en-US');
  const unit = value >= 1000000 ? 1000000 : 1000;
  return '¥' + (value / unit).toLocaleString('en-US', { maximumFractionDigits: 2 }) + (unit === 1000 ? 'K' : 'M');
};
