export const WIDTH = 390;
export const HEIGHT = 844;
export const CAPACITY = 4;
export const COMBO_SECONDS = 5;
export const MAX_FRAME_SECONDS = 0.05;

export const COINS = {
  G: { name: 'Gold', light: '#fff3b4', face: '#e5a94b', edge: '#97531d', shade: '#5e2d16', mark: 0, note: 587.33 },
  J: { name: 'Jade', light: '#ddffe4', face: '#56bd8b', edge: '#257154', shade: '#114735', mark: 1, note: 659.25 },
  R: { name: 'Rose', light: '#ffe0cf', face: '#e98483', edge: '#a04559', shade: '#67263e', mark: 2, note: 783.99 },
  P: { name: 'Pearl', light: '#fffbf1', face: '#b8c6d7', edge: '#697892', shade: '#35425e', mark: 3, note: 880 },
  B: { name: 'Blue', light: '#c8f5ff', face: '#68a8e3', edge: '#375e9c', shade: '#203a68', mark: 4, note: 493.88 },
  V: { name: 'Iris', light: '#f4ddff', face: '#b18ada', edge: '#794d9a', shade: '#503161', mark: 5, note: 523.25 },
};

// Each string is a well, read from bottom to top. An empty string is a free well.
export const LEVELS = [
  { name: 'First Mint', wells: ['GGJ', 'JJG', 'GJ', '', '', ''] },
  { name: 'Rose Change', wells: ['GGRJ', 'JJR', 'RRG', 'JG', '', ''] },
  { name: 'Pearl Counter', wells: ['GGRP', 'PPJJ', 'RRJG', 'JPRG', '', ''] },
  { name: 'Blue Cabinet', wells: ['GGJJ', 'JJBG', 'BBPG', 'PPRR', 'RPBR', ''] },
  { name: 'Double Gold', wells: ['GGRP', 'PGJJ', 'RRJG', 'JPGG', 'RGPG', ''] },
  { name: 'Iris Reserve', wells: ['GVBR', 'PRVV', 'JBBG', 'GPJJ', 'RJPV', 'RBGP', '', '', ''] },
  { name: 'Jade Reserve', wells: ['JGVB', 'PJRV', 'BRJP', 'VGJJ', 'PRGB', 'JBVJ', 'RJPG', '', ''] },
  { name: 'The Exchange', wells: ['GJRV', 'BRVB', 'JGPR', 'VJGP', 'PVJB', 'GBBP', 'BRBB', '', ''] },
  { name: 'House Collection', wells: ['JRGB', 'GGBG', 'JPBV', 'RJJR', 'PJJV', 'BVRG', 'JVGG', 'JGPP', ''] },
  { name: 'Grand Mint', wells: ['GPRV', 'JGGJ', 'RVVB', 'BJRJ', 'BPPJ', 'GPVB', 'BBJJ', 'RJBB', ''] },
];

export function wellPoint(index, count) {
  return { x: 77 + index % 3 * 118, y: (count > 6 ? 300 : 346) + Math.floor(index / 3) * 112 };
}
