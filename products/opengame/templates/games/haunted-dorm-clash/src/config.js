export const WORLD = { width: 390, height: 560, hall: 195, searchTime: 15, coins: 45 };
export const COLORS = {
  ink: '#0b1022', floor: '#202c48', wall: '#465674', muted: '#a7b2ce',
  light: '#f5f4ff', violet: '#a997ff', player: '#68f4d4', ghost: '#ff4c9d',
  gold: '#ffd477', ice: '#7fdcff', danger: '#ff7390',
};

export const BUILDINGS = {
  door: { name: 'Steel Door', label: 'Door', color: COLORS.violet, cost: 27, max: 5, detail: 'Raises door HP and restores armor.' },
  generator: { name: 'Coin Generator', label: 'Mint', color: COLORS.gold, cost: 25, max: 3, detail: '+3 coins/sec per level.' },
  turret: { name: 'Auto-Turret', label: 'Turret', color: COLORS.player, cost: 35, max: 3, detail: 'Fires faster and hits harder at higher levels.' },
  repair: { name: 'Repair Bench', label: 'Repair', color: COLORS.ice, cost: 29, max: 3, detail: 'Restores 4 door HP/sec per level.' },
  freeze: { name: 'Freeze Trap', label: 'Freeze', color: '#c9b5ff', cost: 30, max: 3, detail: 'Periodically slows the ghost and its strikes.' },
};

export const NIGHTS = [
  { name: 'Lights Out', seconds: 54, hp: 290, damage: 19, speed: 105, stages: [0, 1] },
  { name: 'Hall Watch', seconds: 62, hp: 360, damage: 24, speed: 112, stages: [2, 3] },
  { name: 'Cold Floor', seconds: 70, hp: 445, damage: 29, speed: 120, stages: [4, 5] },
  { name: 'Dead Circuit', seconds: 77, hp: 535, damage: 32, speed: 128, stages: [6, 7] },
  { name: 'Red Hour', seconds: 85, hp: 630, damage: 36, speed: 136, stages: [8, 9] },
  { name: 'Last Light', seconds: 93, hp: 745, damage: 41, speed: 144, stages: [10, 11] },
];

// Room order, strike cadence and siege length change halfway through each night.
export const STAGES = [
  { route: [0, 3, 4, 1, 2, 5], strike: 1.26, siege: 6.2 },
  { route: [5, 2, 3, 0, 1, 4], strike: 1.12, siege: 7.1 },
  { route: [1, 4, 2, 5, 0, 3], strike: 1.22, siege: 6.6 },
  { route: [4, 0, 5, 2, 3, 1], strike: 1.07, siege: 7.6 },
  { route: [2, 1, 5, 4, 0, 3], strike: 1.17, siege: 6.9 },
  { route: [3, 0, 2, 4, 5, 1], strike: 1.03, siege: 8.0 },
  { route: [3, 4, 0, 5, 1, 2], strike: 1.14, siege: 7.2 },
  { route: [1, 2, 4, 0, 3, 5], strike: 0.99, siege: 8.3 },
  { route: [4, 3, 5, 2, 0, 1], strike: 1.10, siege: 7.5 },
  { route: [2, 5, 1, 3, 4, 0], strike: 0.95, siege: 8.5 },
  { route: [5, 0, 4, 1, 3, 2], strike: 1.06, siege: 7.8 },
  { route: [0, 4, 3, 5, 2, 1], strike: 0.90, siege: 9.0 },
];

export const ROOMS = Array.from({ length: 6 }, (_, id) => {
  const left = id % 2 === 0;
  const x = left ? 19 : 231;
  const y = 39 + Math.floor(id / 2) * 158;
  return {
    id, x, y, w: 140, h: 132, left, sign: `10${id + 1}`,
    bed: { x: x + (left ? 29 : 111), y: y + 57 },
    door: { x: x + (left ? 140 : 0), y: y + 88 },
    tiles: [0, 1, 2, 3].map(tile => ({
      x: x + (left ? 77 : 24) + tile % 2 * 40,
      y: y + 42 + Math.floor(tile / 2) * 39,
    })),
  };
});

export const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
export const price = (type, level = 0) => Math.round(BUILDINGS[type].cost * (1 + level * 0.62));
