export const WIDTH = 432;
export const HEIGHT = 768;
export const GRID = { x: 34, y: 326, columns: 5, rows: 5, tile: 66, pitch: 74 };
export const MAX_FRAME = 0.05;
export const COMBO_WINDOW = 2.8;
export const STORAGE_SLOT = 'merge-dream-home.v2';
export const FAMILIES = {
  tools: { label: 'Tools', palette: ['#fff0c2', '#edbd69', '#9f542c'], items: ['Hammer', 'Paint Brush', 'Paint Tin', 'Toolbox', 'Workshop Kit'] },
  flowers: { label: 'Flowers', palette: ['#e9f4cf', '#afd891', '#39775e'], items: ['Seedling', 'Pink Bloom', 'Flowerpot', 'Bouquet', 'Rose Basket'] },
  decor: { label: 'Decor', palette: ['#f7e6fa', '#cfb4ee', '#77528f'], items: ['Ribbon', 'Cushion', 'Table Lamp', 'Mantel Clock', 'Sitting Bench'] },
};
export const FAMILY_IDS = Object.keys(FAMILIES);

// Orders use [family, tier, quantity]. Starter tiles use [cell, family, tier].
const T = 'tools';
const F = 'flowers';
const D = 'decor';
export const LEVELS = [
  { name: 'The Front Porch', orders: [['Touch up the trim', T, 2, 1], ['Plant the window box', F, 2, 1], ['Dress the entry bench', D, 2, 1]], stock: [3, 3, 3], starter: [[5,T,1],[6,T,1],[8,F,1],[13,F,1],[16,D,1],[18,D,1]] },
  { name: 'The Rose Walk', orders: [['Prep the gate', T, 2, 1], ['Pot the first roses', F, 3, 1], ['Soften the garden seat', D, 2, 2]], stock: [3, 4, 5], starter: [[1,F,2],[6,F,1],[13,D,2],[17,T,1]] },
  { name: 'The Reading Nook', orders: [['Paint the shelves', T, 3, 1], ['Light the reading table', D, 3, 1], ['Plant a pair of blooms', F, 2, 2]], stock: [4, 5, 5], starter: [[2,D,1],[9,T,2],[12,F,2],[19,T,1]] },
  { name: 'The Sunroom', orders: [['Paint both window frames', T, 3, 2], ['Arrange a centerpiece', F, 4, 1], ['Light the sideboard', D, 3, 1]], stock: [7, 6, 4], starter: [[3,F,3],[7,T,2],[11,D,2],[16,T,1]] },
  { name: 'The Guest Suite', orders: [['Stock the repair shelf', T, 4, 1], ['Light both nightstands', D, 3, 2], ['Set out fresh flowers', F, 4, 1]], stock: [7, 9, 6], starter: [[4,D,2],[6,T,3],[14,F,1],[22,F,2]] },
  { name: 'The Veranda', orders: [['Paint the French doors', T, 3, 2], ['Fill the rose basket', F, 5, 1], ['Wind the mantel clock', D, 4, 1]], stock: [8, 10, 8], starter: [[0,F,4],[8,D,2],[10,T,2],[19,F,1],[23,D,1]] },
  { name: 'The Carriage House', orders: [['Set up the workshop', T, 5, 1], ['Hang flower baskets', F, 3, 2], ['Furnish the waiting area', D, 5, 1]], stock: [11, 8, 12], starter: [[3,T,4],[6,D,3],[11,F,2],[15,D,2],[21,T,1]] },
  { name: 'The Conservatory', orders: [['Stock both toolboxes', T, 4, 2], ['Fill two rose baskets', F, 5, 2], ['Add a sitting bench', D, 5, 1]], stock: [13, 21, 11], starter: [[1,F,4],[5,D,4],[9,T,3],[12,F,3],[18,F,2],[23,T,1]] },
  { name: 'The Villa Reveal', orders: [['Finish both workshops', T, 5, 2], ['Fill the terrace with roses', F, 5, 2], ['Furnish the grand terrace', D, 5, 2]], stock: [25, 25, 25], starter: [[1,T,4],[3,D,4],[6,F,4],[13,T,2],[16,F,2],[18,D,2]] },
];
