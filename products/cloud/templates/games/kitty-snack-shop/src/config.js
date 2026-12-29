export const VIEW = { width: 432, height: 768 };
export const PALETTE = {
  ink: '#392622', plum: '#643744', cream: '#fff1d6',
  gold: '#ffc66d', coral: '#ec775e', teal: '#32786d', mint: '#a9e0b8',
};
export const RECIPES = [
  { name: 'Honey Taiyaki', short: 'Taiyaki', tool: 'Fish griddle', time: 2.5, hold: 12, price: 12, tint: '#f4b353' },
  { name: 'Berry Dango', short: 'Dango', tool: 'Bamboo steamer', time: 3.3, hold: 11, price: 15, tint: '#ed8da5' },
  { name: 'Matcha Latte', short: 'Matcha', tool: 'Tea kettle', time: 4, hold: 10, price: 18, tint: '#a6c67b' },
];
export const UPGRADES = [
  { name: 'Hotter Stove', cost: 34, description: 'Cook 20% faster per tier' },
  { name: 'Cozy Seats', cost: 28, description: 'Guests wait 3 seconds longer per tier' },
];
export const MAX_UPGRADE = 2;
export const MODES = {
  cozy: { name: 'Cozy', patience: 1, pace: 1, tip: 0 },
  rush: { name: 'Rush', patience: .77, pace: .76, tip: 4 },
};

// Orders use recipe indices. The last orders give you a chance to recover from misses.
const stage = (name, limit, goal, interval, patience, menuSize, tickets, light) =>
  ({ name, limit, goal, interval, patience, menuSize, tickets: [...tickets].map(Number), light });

export const LEVELS = [
  stage('Opening Day',       48,  5, 5.5, 16, 1, '0000000',         '#ffd589'),
  stage('Berry Morning',     55,  7, 5.1, 16, 2, '010110100',       '#ffc897'),
  stage('Lunch at the Lane', 56,  8, 4.8, 15, 2, '1010011100',      '#ffb691'),
  stage('Matcha Hour',        59,  9, 4.6, 15, 3, '20121020112',     '#c9d99a'),
  stage('Rainy Day Café',     62, 10, 4.4, 14, 3, '112020110202',    '#a8c0bf'),
  stage('Sunset Special',     64, 11, 4.1, 14, 3, '2102210012011',   '#efab91'),
  stage('Lantern Lane',       64, 12, 3.9, 13, 3, '20110221200211',  '#dda0a5'),
  stage('Night Market',       65, 13, 3.7, 13, 3, '122010021212010', '#b4a5c6'),
  stage('Moonlight Picnic',   65, 14, 3.4, 12, 3, '2102112020012210','#aaaad0'),
  stage('Honeybell Festival', 67, 15, 3.2, 12, 3, '22010121200211021', '#efb38e'),
];
