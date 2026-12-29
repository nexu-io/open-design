export const VIEW = { width: 390, height: 693.333 };
export const FARM = {
  baseCapacity: 4,
  capacityPerBarn: 3,
  maxUpgrade: 4,
  firstFleece: 2,
  regrowSeconds: 5.5,
  woolPerCloth: 2,
  baseSale: 18,
  saleBonus: 3,
  streakSeconds: 13,
  maxStreak: 4,
  breedCost: 13,
  barnCost: 26,
  loomCost: 24,
};

export const LEVELS = [
  { name: 'First Fleece', goal: 72, seconds: 85, sheep: 3, coins: 28, wool: 0, barn: 1, loom: 1 },
  { name: 'Sunny Acres', goal: 120, seconds: 82, sheep: 3, coins: 29, wool: 2, barn: 1, loom: 1 },
  { name: 'Market Morning', goal: 180, seconds: 80, sheep: 4, coins: 28, wool: 2, barn: 1, loom: 1 },
  { name: 'Meadow Mill', goal: 245, seconds: 78, sheep: 4, coins: 38, wool: 4, barn: 1, loom: 1 },
  { name: 'Hilltop Flock', goal: 320, seconds: 76, sheep: 5, coins: 36, wool: 2, barn: 2, loom: 1 },
  { name: 'Golden Bobbin', goal: 390, seconds: 74, sheep: 5, coins: 36, wool: 4, barn: 2, loom: 2 },
  { name: 'Harvest Fair', goal: 480, seconds: 72, sheep: 5, coins: 44, wool: 4, barn: 2, loom: 2 },
  { name: 'Highland Wool', goal: 570, seconds: 70, sheep: 6, coins: 42, wool: 4, barn: 2, loom: 2 },
  { name: 'Countryside Guild', goal: 675, seconds: 68, sheep: 7, coins: 45, wool: 6, barn: 2, loom: 3 },
  { name: 'Golden Pastures', goal: 800, seconds: 65, sheep: 8, coins: 49, wool: 6, barn: 3, loom: 3 },
];

export const PALETTE = {
  ink: '#193b30', cream: '#fff8dc', gold: '#ffd477',
  grassTop: '#c6df70', grassBottom: '#75aa50', grassEdge: '#568044',
  earthTop: '#af804e', earthBottom: '#795239',
  fleece: ['#fffcdf', '#fff5d8', '#fff0e1'],
  shadow: 'rgba(38,66,41,.23)',
};

export const SPOTS = {
  barn: [92, 236], loom: [297, 254], market: [290, 367], flock: [168, 332],
};
