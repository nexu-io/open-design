export const VIEW = { width: 400, height: 711 };
export const BOARD = { columns: 5, rows: 6, x: 25, y: 254, cell: 70, row: 58 };
export const TIMING = { maxFrame: 0.05, drop: 0.24, merge: 0.27 };
export const COLORS = [
  ['#DEF7A1', '#A7DB6E', '#649A48', '#24472C'],
  ['#FFE9A3', '#FFCB68', '#D48636', '#603721'],
  ['#FFC3B2', '#FF8C87', '#C95060', '#632A3C'],
  ['#B6F1E7', '#70D5CB', '#35968F', '#16494C'],
  ['#DFCFFF', '#B498EB', '#7653AF', '#392567'],
  ['#FFD0E5', '#EC90BE', '#AC4C86', '#5D2551'],
  ['#BDE2FF', '#7AB1F2', '#446BC2', '#253E73'],
  ['#F6D5AA', '#F5A569', '#BF6242', '#582B27'],
  ['#ACF2BC', '#65CB99', '#2B885D', '#194C35'],
  ['#EEE5FF', '#C4ADFA', '#7852C2', '#3F2675'],
  ['#FFF4C3', '#F8D379', '#B98538', '#61421B'],
];

export function palette(value) {
  return COLORS[(Math.log2(value) - 1) % COLORS.length];
}

// Columns are written from the floor up. Openings repeat if moves outlast the list.
export const STAGES = [
  { name: 'First Sprout', goal: 4, moves: 5,
    stacks: [[], [2], [], [], []], opening: [2, 2, 4, 2] },
  { name: 'Side by Side', goal: 8, moves: 5,
    stacks: [[2, 4], [], [], [2], []], opening: [2, 4, 2, 4] },
  { name: 'Double Bloom', goal: 16, moves: 6,
    stacks: [[2], [8, 4, 2], [], [4], []], opening: [4, 2, 2, 4, 8] },
  { name: 'Cross Pollination', goal: 32, moves: 7,
    stacks: [[4, 8], [16, 4], [2], [8, 4], [2]], opening: [2, 8, 4, 4, 8, 2] },
  { name: 'Terrace Trail', goal: 64, moves: 7,
    stacks: [[8, 16, 4], [32, 8], [16, 4], [8, 2], [4, 8]], opening: [16, 2, 8, 8, 4, 4] },
  { name: 'Hidden Harvest', goal: 128, moves: 8,
    stacks: [[16, 4, 8], [32, 16], [64, 32, 16, 8, 4], [8, 4, 2], [32, 8]], opening: [32, 2, 8, 4, 16, 32, 4] },
  { name: 'Canopy Climb', goal: 256, moves: 8,
    stacks: [[32, 64, 16, 8], [128, 32, 8], [64, 16, 4, 32], [16, 8, 16], [32, 4, 8, 4]], opening: [32, 16, 64, 8, 8, 8, 16, 4] },
  { name: 'High Branches', goal: 512, moves: 9,
    stacks: [[64, 16, 32, 8], [128, 64, 16], [256, 128, 32, 16], [32, 8, 64, 32], [64, 32, 8, 16]], opening: [32, 32, 32, 16, 8, 8, 64, 16, 8] },
  { name: 'Golden Orchard', goal: 1024, moves: 9,
    stacks: [[64, 128, 32, 16, 64], [256, 32, 16, 8], [512, 256, 64, 32, 8], [32, 64, 8, 16], [128, 16, 32, 8, 16]], opening: [64, 32, 16, 8, 64, 16, 8, 32, 16] },
  { name: 'Crown of 2048', goal: 2048, moves: 10,
    stacks: [[128, 256, 32, 16, 8], [64, 32, 64, 8, 4], [1024, 512, 128, 32, 16], [256, 64, 16, 64, 8], [64, 128, 32, 16, 32]], opening: [32, 64, 8, 16, 32, 16, 64, 128, 8, 32] },
];

export const ENDLESS = {
  name: 'Endless Garden', goal: 0, moves: Infinity,
  stacks: [[], [], [], [], []], opening: [2, 2, 4, 2, 4, 8, 2],
};
