export const PRODUCTS = [
  { id: 'alloy', label: 'Alloy', color: '#ffbf78', mid: '#9c5934', dark: '#42302d', time: 2.35 },
  { id: 'bio', label: 'Biofuel', color: '#b9f982', mid: '#4e974b', dark: '#223b2c', time: 2.65 },
  { id: 'cell', label: 'Cells', color: '#8dece2', mid: '#388889', dark: '#1d393e', time: 2.9 },
];

export const PALETTE = {
  text: '#f0fae2', mint: '#c9fa9b', dim: '#a0c2aa',
  steel: '#304e45', darkSteel: '#172b28', edge: '#527269',
};

export const RULES = {
  sale: 18,
  comboBonus: 4,
  comboLimit: 5,
  upgradeCost: 48,
  upgradeScale: 1.55,
  upgradeLimit: 3,
  boost: .74,
  expiryPenalty: 2,
  maxFrame: .05,
};

export const LEVELS = [
  { name: 'Greenline Yard', seconds: 42, goal: 245, window: 9, speed: 1, orders: [0, 1, 2, 0, 1, 2] },
  { name: 'Ash Canal', seconds: 42, goal: 315, window: 8, speed: 1, orders: [1, 0, 1, 2, 0, 2, 1, 0], tint: '#eb9e65' },
  { name: 'Moss Relay', seconds: 41, goal: 366, window: 7.8, speed: 1.05, orders: [2, 1, 1, 0, 2, 0, 0, 1], tint: '#bce089' },
  { name: 'Copper Flats', seconds: 41, goal: 434, window: 7, speed: 1.05, orders: [0, 0, 2, 1, 0, 2, 1, 0], tint: '#f4a46e' },
  { name: 'Salt Vault', seconds: 40, goal: 480, window: 6.6, speed: 1.1, orders: [2, 2, 0, 1, 0, 2, 1, 1], tint: '#98ddd8' },
  { name: 'Verdant Silo', seconds: 40, goal: 540, window: 6.1, speed: 1.1, orders: [1, 1, 0, 1, 2, 2, 0, 1, 2], tint: '#a6e879' },
  { name: 'Blackwater Lock', seconds: 39, goal: 575, window: 5.7, speed: 1.13, orders: [2, 0, 0, 1, 2, 2, 1, 1, 0], tint: '#98bfe5' },
  { name: 'Storm Foundry', seconds: 39, goal: 630, window: 5.4, speed: 1.15, orders: [0, 1, 0, 0, 2, 1, 2, 2, 0], tint: '#fed095' },
  { name: 'Last Reservoir', seconds: 38, goal: 665, window: 5, speed: 1.18, orders: [1, 2, 1, 1, 0, 2, 0, 0, 2], tint: '#a8f4bb' },
  { name: 'Doom Terminal', seconds: 37, goal: 720, window: 4.7, speed: 1.2, orders: [2, 2, 1, 0, 0, 0, 1, 2, 1, 1], tint: '#f2e29b' },
];
