export const COINS = [
  { value: 1, color: '#51d6a5', edge: '#15846b', ink: '#104d41', shine: '#bdffe1' },
  { value: 5, color: '#ffb857', edge: '#bc6328', ink: '#713914', shine: '#fff1b2' },
  { value: 10, color: '#bba7ff', edge: '#7560c4', ink: '#413276', shine: '#f0e6ff' },
  { value: 25, color: '#62cbfa', edge: '#307cae', ink: '#144765', shine: '#d6faff' },
  { value: 50, color: '#ff8eac', edge: '#b94673', ink: '#742546', shine: '#ffe1ec' },
  { value: 100, color: '#ffe37a', edge: '#bb8830', ink: '#654518', shine: '#fff8c9' },
];

export const BOARD = { columns: 3, spacing: 1.63, coinRadius: 0.49, chipHeight: 0.175 };
export const STORAGE_SLOT = 'coin-stack-sort.v2';

// Stacks are listed bottom first. Each deal packet fills one empty tray.
// Coin indices refer to the editable denominations above.
export const LEVELS = [
  { name: 'First Mint', capacity: 3, target: 2, slots: 5, start: [[0,1],[0,0],[1],[],[]], deals: [[0]], unlocks: [1] },
  { name: 'Copper Counter', capacity: 3, target: 2, slots: 5, start: [[1,0],[0,1],[0,2],[2,0],[]], deals: [[1,1],[0,0]], unlocks: [1] },
  { name: 'Market Day', capacity: 3, target: 3, slots: 6, start: [[0,1,2],[1,0],[0,2],[2,1],[1,1],[]], deals: [[1,0],[1,1]], unlocks: [2] },
  { name: 'Velvet Drawer', capacity: 3, target: 3, slots: 6, start: [[2,0,1],[0,2,1],[1,0,2],[2,1],[0,0],[]], deals: [[2,0],[1,2]], unlocks: [1,3] },
  { name: 'Night Exchange', capacity: 4, target: 3, slots: 6, start: [[0,2,1],[1,0,2],[2,2,0],[1,1,0],[0,0,1],[]], deals: [[2,2],[0,1,1]], unlocks: [2] },
  { name: 'Blue Hour', capacity: 4, target: 4, slots: 6, start: [[2,3,1],[1,2,3],[3,1,2],[2,1,3],[1,2,2],[]], deals: [[0,0,0],[2,1,1],[3,0]], unlocks: [1,3] },
  { name: 'Rose Reserve', capacity: 4, target: 4, slots: 6, start: [[3,0,1,2],[2,1,0,3],[1,3,2],[2,0,1],[0,2,3],[]], deals: [[2,2],[3,1,1]], unlocks: [2,4] },
  { name: 'Golden Ledger', capacity: 4, target: 5, slots: 7, start: [[4,2,3],[3,4,2],[2,3,2],[2,3,3],[3,2,2],[1,1],[]], deals: [[1,2,1],[4,1,1]], unlocks: [2,5] },
  { name: 'Vault Transfer', capacity: 4, target: 5, slots: 7, start: [[4,0,2,3],[3,4,1,2],[2,3,0,1],[1,2,3],[3,1,2],[2,1,3],[]], deals: [[0,0,0],[1,2],[4,3]], unlocks: [3,5] },
  { name: 'Grand Reserve', capacity: 4, target: 5, slots: 7, start: [[4,2,1,0],[3,0,2,1],[1,4,0,3],[0,3,1,2],[2,1,3],[3,2,1],[]], deals: [[2,0,0],[1,3,1],[4,2,2]], unlocks: [3,6] },
];
