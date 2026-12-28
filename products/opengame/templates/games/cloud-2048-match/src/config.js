export const FIELD = {
  width: 390, height: 844, columns: 5, rows: 7,
  left: 31, top: 287, cell: 66, row: 60, tile: 59, tileHeight: 53
};

export const TIMING = { maxFrame: 0.05, drop: 0.19, merge: 0.22 };

// Each stack starts at ground level. The opening supply is deterministic.
export const STAGES = [
  { name: 'Meadow Drift', goal: 32, moves: 12, sky: '#88bfdb', stacks: [[2], [4], [16, 8], [2], []], supply: [4, 4, 2, 8, 4] },
  { name: 'Dewpoint', goal: 64, moves: 13, sky: '#7fbce0', stacks: [[4, 2], [32, 16, 8], [4], [8, 2], [2]], supply: [4, 2, 4, 8, 2, 4] },
  { name: 'Cotton Ridge', goal: 128, moves: 14, sky: '#89bfe4', stacks: [[8, 2], [4, 8], [64, 32, 16], [8, 4], [16, 2]], supply: [4, 8, 4, 4, 4, 8, 2] },
  { name: 'Blue Hour', goal: 256, moves: 15, sky: '#8aaded', stacks: [[16, 8, 2], [32, 4], [4, 8], [128, 64, 32], [8, 16]], supply: [8, 4, 8, 2, 16, 8, 8, 4] },
  { name: 'Moonlit Drift', goal: 512, moves: 16, sky: '#a3aaf1', stacks: [[8, 16, 4], [256, 128, 64, 32], [16, 4, 2], [16, 32, 8], [32, 8]], supply: [4, 8, 16, 2, 8, 16, 4, 4] },
  { name: 'Peach Horizon', goal: 1024, moves: 17, sky: '#efafe0', stacks: [[64, 16, 4, 8], [16, 4, 2], [8, 16, 4], [512, 256, 128, 64], [16, 8, 2]], supply: [16, 4, 8, 16, 2, 16, 8, 8] },
  { name: 'Halo Crossing', goal: 2048, moves: 18, sky: '#b2b0f5', stacks: [[64, 16, 8], [32, 8, 16, 2], [1024, 512, 256, 128], [16, 4, 32], [32, 8, 4]], supply: [16, 8, 32, 4, 16, 32, 4, 8, 16] },
  { name: 'Quiet Zenith', goal: 2048, moves: 16, sky: '#8acbe2', stacks: [[64, 32, 16, 8, 4], [1024, 512, 256, 128, 64], [16, 8, 4, 2, 8], [32, 16, 8, 4], [64, 8, 16, 2]], supply: [4, 8, 4, 16, 2, 8, 16, 4, 32, 8] },
  { name: 'Aurora Shelf', goal: 2048, moves: 15, sky: '#9bdfce', stacks: [[64, 32, 4, 16, 8, 4], [32, 16, 8, 32, 4], [128, 64, 32, 16, 8], [1024, 512, 256, 128, 64, 32], [64, 32, 8, 4, 2]], supply: [4, 8, 4, 8, 2, 4, 16, 4, 8, 8] },
  { name: 'Crown of Clouds', goal: 2048, moves: 13, sky: '#f5cc9c', stacks: [[1024, 512, 256, 128, 64, 32, 16], [64, 32, 16, 8, 4, 2], [128, 64, 32, 16, 2, 8], [64, 32, 16, 8, 4, 2], [128, 32, 16, 8, 16, 8]], supply: [4, 8, 4, 8, 2, 4, 8, 4, 16, 8] }
];

const PALETTES = [
  ['#f3fdff', '#c3eafb', '#7ab7df', '#244970'],
  ['#e7fcff', '#95d9f5', '#5b9ed3', '#183f6b'],
  ['#ddfbff', '#81c6fc', '#6390da', '#203e75'],
  ['#e2edff', '#a0b9ff', '#7c88e4', '#26386c'],
  ['#f0e9ff', '#c4aaf7', '#9280dd', '#473368'],
  ['#fce8ff', '#e0aceb', '#b07cce', '#573261'],
  ['#ffe9f4', '#f3aecd', '#cf80ba', '#692c56'],
  ['#fff0e9', '#fac0bb', '#e68c9c', '#77384d'],
  ['#fff0d3', '#f8c497', '#dc9276', '#693e3e'],
  ['#fff5d3', '#ffda86', '#df9c56', '#754730'],
  ['#fffcd9', '#ffde81', '#dfaa40', '#71491d']
];

export function palette(value) {
  return PALETTES[Math.min(PALETTES.length - 1, Math.max(0, Math.log2(value) - 1))];
}
