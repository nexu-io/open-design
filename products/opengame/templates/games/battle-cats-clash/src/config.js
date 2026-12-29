export const FIELD = { width: 720, left: 49, right: 671 };
export const WALLET = { caps: [260, 390, 530, 700], rates: [19, 25, 32, 41], prices: [95, 155, 230], start: 115 };
export const CANNON = { recharge: 21, initial: 8, damage: 105, knockback: 56 };
export const PALETTE = {
  ink: '#302039', butter: '#ffe499', cream: '#fff5df', blue: '#5579dc',
  coral: '#f6756a', mint: '#92efd1', gold: '#ffc257', violet: '#9b83e9',
};

export const CATS = [
  { id: 'basic', name: 'Basic Cat', label: 'Basic', role: 'All-rounder', cost: 45, hp: 74, power: 16, speed: 42, range: 21, rhythm: .81, cooldown: 1.3, radius: 12, color: '#fff0dc' },
  { id: 'tank', name: 'Tank Cat', label: 'Tank', role: 'Frontline', cost: 80, hp: 205, power: 12, speed: 29, range: 22, rhythm: .95, cooldown: 3, radius: 16, color: '#b5ccff' },
  { id: 'ninja', name: 'Ninja Cat', label: 'Ninja', role: 'Fast striker', cost: 115, hp: 83, power: 31, speed: 68, range: 23, rhythm: .59, cooldown: 3.5, radius: 12, color: '#a38cde' },
  { id: 'archer', name: 'Archer Cat', label: 'Archer', role: 'Ranged', cost: 150, hp: 71, power: 35, speed: 35, range: 111, rhythm: 1.2, cooldown: 4.5, radius: 12, color: '#bde8a6' },
  { id: 'titan', name: 'Titan Cat', label: 'Titan', role: 'Heavy hitter', cost: 245, hp: 310, power: 78, speed: 24, range: 32, rhythm: 1.37, cooldown: 8, radius: 20, color: '#ffd284' },
];

export const ENEMIES = {
  mutt: { hp: 61, power: 12, speed: 35, range: 20, rhythm: .9, radius: 12, reward: 16, color: '#efb689' },
  bouncer: { hp: 87, power: 21, speed: 51, range: 23, rhythm: .84, radius: 13, reward: 23, color: '#f691a9' },
  imp: { hp: 77, power: 19, speed: 29, range: 100, rhythm: 1.35, radius: 12, reward: 25, color: '#cea9f8' },
  brute: { hp: 199, power: 31, speed: 24, range: 26, rhythm: 1.15, radius: 18, reward: 36, color: '#ed9879' },
  king: { hp: 345, power: 53, speed: 21, range: 37, rhythm: 1.3, radius: 23, reward: 75, color: '#f0aa77' },
};

export const MODES = [
  { id: 'campaign', name: 'Campaign', hp: 1, power: 1, income: 1 },
  { id: 'rush', name: 'Rush', hp: 1.07, power: 1.15, income: 1.22 },
];

// Each wave lists its starting second, followed by enemies released one at a time.
export const STAGES = [
  { name: 'Sunpatch Meadow', hp: 460, strength: .86, interval: 7.2, patrol: ['mutt', 'mutt', 'bouncer'], waves: [[2, 'mutt'], [11, 'mutt', 'mutt'], [24, 'bouncer']] },
  { name: 'Clover Crossing', hp: 555, strength: .93, interval: 6.9, patrol: ['mutt', 'bouncer'], waves: [[2, 'mutt', 'mutt'], [14, 'bouncer'], [27, 'mutt', 'bouncer']] },
  { name: 'Puddle Parade', hp: 650, strength: 1, interval: 6.5, patrol: ['mutt', 'imp', 'bouncer'], waves: [[2, 'mutt', 'bouncer'], [15, 'imp'], [27, 'bouncer', 'mutt', 'imp']] },
  { name: 'Bramble Gate', hp: 745, strength: 1.06, interval: 6.1, patrol: ['bouncer', 'mutt', 'brute'], waves: [[2, 'mutt', 'bouncer'], [14, 'brute'], [30, 'bouncer', 'brute']] },
  { name: 'Windmill Watch', hp: 850, strength: 1.12, interval: 5.9, patrol: ['brute', 'imp', 'mutt'], waves: [[2, 'brute'], [13, 'mutt', 'imp'], [28, 'brute', 'imp', 'bouncer']] },
  { name: 'Honeyhill Pass', hp: 960, strength: 1.18, interval: 5.7, patrol: ['bouncer', 'brute', 'imp'], waves: [[2, 'bouncer', 'bouncer'], [15, 'brute', 'imp'], [32, 'king']] },
  { name: 'Mushroom March', hp: 1080, strength: 1.23, interval: 5.5, patrol: ['imp', 'bouncer', 'brute'], waves: [[2, 'mutt', 'imp'], [11, 'brute', 'bouncer'], [23, 'imp', 'imp', 'king']] },
  { name: 'Butterstone Keep', hp: 1200, strength: 1.29, interval: 5.2, patrol: ['brute', 'bouncer', 'brute', 'imp'], waves: [[2, 'brute', 'mutt'], [14, 'bouncer', 'imp'], [25, 'king', 'brute']] },
  { name: 'Thistle Crown', hp: 1340, strength: 1.35, interval: 5, patrol: ['king', 'imp', 'mutt', 'brute', 'bouncer'], waves: [[2, 'bouncer', 'imp'], [12, 'brute', 'brute'], [24, 'king', 'imp'], [39, 'bouncer', 'king']] },
  { name: 'Biscuit Citadel', hp: 1490, strength: 1.41, interval: 4.8, patrol: ['brute', 'imp', 'king', 'bouncer', 'mutt'], waves: [[2, 'brute', 'bouncer'], [12, 'king', 'imp'], [23, 'brute', 'imp', 'bouncer'], [37, 'king', 'king']] },
];
