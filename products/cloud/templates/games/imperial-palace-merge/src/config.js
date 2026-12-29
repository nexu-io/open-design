export const WIDTH = 390;
export const HEIGHT = 694;
export const BOARD = { x: 22, y: 226, size: 346, padding: 9, gap: 5, columns: 4 };
export const COMBO_WINDOW = 3.4;
export const STORAGE_SLOT = 'imperial-palace-merge.v2';

// Each rank supplies an individual silk palette and a silhouette for the portrait painter.
export const RANKS = [
  { name: 'Palace Maid', silk: '#438d75', shade: '#183f3e', light: '#a0dd9d', ground: '#284d46' },
  { name: 'Attendant', silk: '#b45b78', shade: '#622c59', light: '#f0adad', ground: '#60394e' },
  { name: 'Court Lady', silk: '#587fbb', shade: '#313f76', light: '#a7cfee', ground: '#36476b' },
  { name: 'Noble Lady', silk: '#a973bf', shade: '#543477', light: '#edb9ea', ground: '#544064' },
  { name: 'Imperial Consort', silk: '#328e91', shade: '#1b4a63', light: '#88e1cf', ground: '#255b60' },
  { name: 'Royal Consort', silk: '#be4b55', shade: '#742e48', light: '#f79d89', ground: '#733b43' },
  { name: 'Empress', silk: '#d68c35', shade: '#8a4239', light: '#ffe29c', ground: '#825536' },
];

export const COSTUMES = [
  { name: 'Court Silk', trim: '#ffe0a0', cost: 0, rank: 0 },
  { name: 'Jade Brocade', trim: '#c5ffcc', lining: '#25806d', embroidery: 5, cost: 35, rank: 2 },
  { name: 'Moon Pearl', trim: '#e1d6ff', lining: '#775898', embroidery: 7, cost: 85, rank: 3 },
  { name: 'Crimson Phoenix', trim: '#ffb3a1', lining: '#ab4645', embroidery: 9, cost: 150, rank: 5 },
];

// A seed maps board positions to ranks. Draw lists are read left to right.
export const LEVELS = [
  { name: 'The Inner Gate', numeral: 'I', goal: 2, seed: { 5: 0, 10: 1 }, draw: [0, 0, 0] },
  { name: 'Jade Courtyard', numeral: 'II', goal: 3, seed: { 2: 1, 5: 0, 9: 1 }, draw: [0, 1, 0, 0, 0] },
  { name: 'Peony Banquet', numeral: 'III', goal: 3, seed: { 0: 0, 3: 2, 6: 0, 9: 0 }, draw: [0, 0, 0] },
  { name: 'Hall of Lanterns', numeral: 'IV', time: 100, goal: 4, seed: { 1: 1, 4: 2, 6: 1, 9: 1, 12: 0 }, draw: [0, 1, 0, 1, 0] },
  { name: 'Moon Pavilion', numeral: 'V', time: 95, goal: 4, seed: { 0: 1, 2: 0, 3: 2, 8: 1, 11: 0 }, draw: [2, 1, 0, 0, 0] },
  { name: 'The Golden Audience', numeral: 'VI', time: 95, goal: 5, seed: { 1: 2, 3: 0, 4: 3, 6: 1, 8: 2, 13: 2 }, draw: [1, 2, 0, 2, 0, 0, 1] },
  { name: 'Garden of Seals', numeral: 'VII', time: 85, goal: 5, seed: { 0: 2, 3: 2, 4: 1, 7: 3, 8: 2, 11: 0, 12: 1 }, draw: [0, 1, 1, 0, 0, 0, 0] },
  { name: 'Phoenix Procession', numeral: 'VIII', time: 80, goal: 5, seed: { 0: 3, 1: 2, 3: 1, 4: 0, 6: 2, 7: 0, 8: 3, 9: 1, 11: 0, 12: 0 }, draw: [1, 0, 0, 0, 0] },
  { name: 'Throne of Silk', numeral: 'IX', time: 85, goal: 6, seed: { 0: 4, 2: 2, 4: 3, 5: 2, 7: 2, 9: 1, 10: 2, 13: 1, 15: 0 }, draw: [2, 0, 2, 2, 2, 0, 1, 0] },
  { name: 'The Coronation', numeral: 'X', time: 80, goal: 6, seed: { 0: 4, 1: 2, 2: 0, 3: 1, 4: 3, 5: 1, 6: 0, 8: 3, 9: 2, 10: 1, 11: 0, 12: 2, 14: 0 }, draw: [0, 2, 0, 2, 2, 2, 0, 0] },
];
