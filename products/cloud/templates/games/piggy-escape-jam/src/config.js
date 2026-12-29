export const BOARD = { width: 400, height: 800, cell: 53, centerX: 200, centerY: 379, titleCenterY: 397 };
export const RULES = { chances: 3, comboWindow: 1.65, maxCombo: 5, baseScore: 100, comboBonus: 25 };
export const DIRECTIONS = {
  U: { dx: 0, dz: -1, angle: -Math.PI / 2 },
  R: { dx: 1, dz: 0, angle: 0 },
  D: { dx: 0, dz: 1, angle: Math.PI / 2 },
  L: { dx: -1, dz: 0, angle: Math.PI },
};

// Each letter is a pig and its facing direction. A dot is an empty tile.
export const LEVELS = [
  { name: 'First Out', rows: ['.U.', 'RRR', '.D.'] },
  { name: 'Clover Patch', rows: ['.U.U', 'LRUU', '.D.L', '.D..'] },
  { name: 'Apple Lane', rows: ['.UUL', 'UURR', 'DLLD', '.D.R'] },
  { name: 'Watering Hole', rows: ['.U.LL', 'LUURU', 'LRUUU', 'D.DDL', '.D...'] },
  { name: 'Orchard Crossing', rows: ['UU.LL', 'UURRU', 'LUU.L', 'LDRRR', '.DRD.'] },
  { name: 'Haystack Hill', rows: ['UULL.', 'URURU', 'UULUU', 'DLURR', 'DDLDD'] },
  { name: 'Bramble Run', rows: ['.UU.LL', 'URURUU', 'URURUU', 'DLLDRR', 'DDRDR.', '.DLLD.'] },
  { name: 'Windmill Row', rows: ['UUULLL', 'ULUUUR', 'URUUUU', 'ULURRR', 'DRDRDR', 'DDLDDL'] },
  { name: 'Market Morning', rows: ['ULLLLU', 'UUUURU', 'LUUURU', 'LUUUUR', 'LULLUR', 'LDDDDR'] },
  { name: 'The Great Escape', rows: ['LLLLLU', 'DLRUUU', 'DLRUUU', 'DDRUUU', 'DDRURU', 'DDRRRR'] },
];

export const PIG_COLORS = [
  ['#fff3e8', '#ffb1b1', '#de6388', '#a74362'],
  ['#fff0db', '#ffc3a7', '#e87875', '#ad505d'],
  ['#fff1ff', '#edb9eb', '#bd6cad', '#854575'],
  ['#fff8de', '#ffca92', '#df8664', '#a45145'],
];
