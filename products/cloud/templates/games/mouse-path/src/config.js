// Palette order also sets each pair's insignia. Keep one color per route.
export const PALETTES = [
  { light: '#ffb3a8', base: '#e87983', dark: '#9c3f61' },
  { light: '#ffe59e', base: '#efb855', dark: '#9d6028' },
  { light: '#a8e6d2', base: '#63bda7', dark: '#306f66' },
  { light: '#d4c2fb', base: '#ac8de6', dark: '#624188' },
  { light: '#a5dfff', base: '#63b0e3', dark: '#325d99' },
  { light: '#ffd0a0', base: '#f19456', dark: '#9b4d30' },
  { light: '#e1ecad', base: '#a9c66d', dark: '#586d2b' },
];

export const RULES = {
  routePoints: 100,
  cellPoints: 10,
  clearBonus: 300,
  maxFrameSeconds: 0.05,
  clearRevealMs: 760,
  particleLimit: 170,
};

// Each route starts at a zero-based cell, followed by directions to its cheese.
// Solutions are also the editable stage source, so authoring never requires a solver.
const STAGES = [
  ['First Crumbs', 4, [[15, 'LLLUU'], [0, 'RRRDL'], [5, 'DRR']]],
  ['Butter Nook', 4, [[10, 'RDLLL'], [8, 'RULUR'], [2, 'RDL']]],
  ['The Bread Bin', 5, [[6, 'ULDDRR'], [13, 'ULU'], [3, 'RDDDD'], [23, 'ULL'], [15, 'DRR']]],
  ['Jam Junction', 5, [[16, 'LDRRR'], [24, 'UULU'], [9, 'ULLDL'], [1, 'LDDRRDR']]],
  ['Pickle Pantry', 5, [[2, 'RRDDDD'], [23, 'LLLUR'], [17, 'ULLU'], [0, 'RDRRDD']]],
  ['Cracker Stack', 6, [[6, 'URDDLDD'], [30, 'RUUR'], [26, 'DRU'], [21, 'RUUL'], [15, 'LUURRR'], [11, 'DDDDLU']]],
  ['Moonlit Shelf', 6, [[21, 'DLLLD'], [31, 'RRRRUL'], [22, 'RUL'], [10, 'RULLDD'], [14, 'DLLURUL'], [0, 'RRD']]],
  ['Cheddar Cellar', 6, [[13, 'RDRDLLULDD'], [31, 'RRRRUL'], [22, 'RULLU'], [10, 'RULLLD'], [7, 'ULDD']]],
  ['Midnight Maze', 7, [[34, 'DDLLLLLL'], [35, 'RRRR'], [40, 'ULLLLLUR'], [23, 'RRULURRD'], [26, 'RUUULLLLD'], [8, 'ULDDRR']]],
  ['The Grand Feast', 7, [[32, 'UURRDL'], [33, 'RDDL'], [40, 'LDLUUUUL'], [23, 'DDDLLU'], [36, 'ULURULUURDR'], [2, 'RDRURRDL']]],
];

export function adjacent(a, b, size) {
  return Math.abs(a % size - b % size) + Math.abs(Math.floor(a / size) - Math.floor(b / size)) === 1;
}

export const LEVELS = STAGES.map(([name, size, routes]) => {
  const directions = { U: -size, D: size, L: -1, R: 1 };
  const solution = routes.map(([first, moves]) => {
    const cells = [first];
    for (const move of moves) cells.push(cells.at(-1) + directions[move]);
    return cells;
  });
  return { name, size, solution, pairs: solution.map(cells => [cells[0], cells.at(-1)]) };
});
