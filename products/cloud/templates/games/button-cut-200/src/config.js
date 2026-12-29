export const RULES = {
  pointsPerButton: 100,
  longCutBonus: 55,
  maxCombo: 5,
  maxFrame: 0.04,
  levelsPerStage: 20,
};

export const PALETTE = {
  R: { light: '#ffbec4', mid: '#d94e67', dark: '#841d40', thread: '#ffdee1', holes: 2 },
  C: { light: '#addfd3', mid: '#398f89', dark: '#18504f', thread: '#dcf9ed', holes: 4 },
  G: { light: '#ffe5a3', mid: '#da9a3f', dark: '#8c4c22', thread: '#fff0cf', holes: 2 },
  P: { light: '#dfc9f8', mid: '#8565ab', dark: '#4d336e', thread: '#f6e8ff', holes: 4 },
  B: { light: '#bfe0ff', mid: '#4f85c4', dark: '#284a7c', thread: '#dfedff', holes: 2 },
  O: { light: '#ffd3b1', mid: '#dc7853', dark: '#903e32', thread: '#ffece0', holes: 4 },
};

export const DIRECTIONS = [[1, 0], [0, 1], [1, 1], [-1, 1]];

// The first puzzle of each stage is drawn by hand. The stage then builds
// solvable variations using its dimensions, palette, line lengths and density.
export const STAGES = [
  { name: 'First Stitch', rows: ['RR..', '.C..', '.C.G', '..G.'], colors: 'RCG', groups: 4, longest: 3 },
  { name: 'Bias Cut', rows: ['R...G', '.R.G.', '..G..', '.C...', 'C....'], colors: 'RCG', groups: 5, longest: 3 },
  { name: 'Loose Threads', rows: ['R..RR', '.C...', '....G', '...G.', '.CG..'], colors: 'RCGP', groups: 6, longest: 3 },
  { name: 'Cross Stitch', rows: ['.R..C', 'G.R..', 'G.CR.', 'G....', 'C....'], colors: 'RCGP', groups: 6, longest: 4 },
  { name: 'Color Theory', rows: ['P.C.G', '.R.G.', 'PGRGP', '.G.R.', 'G.C.P'], colors: 'RCGP', groups: 7, longest: 4 },
  { name: 'Patch Work', rows: ['RR.R..', '.C..B.', 'P.C..B', '.P.C..', '..P...', 'G.G.G.'], colors: 'RCGPB', groups: 8, longest: 4 },
  { name: 'The Fitting', rows: ['.O..O.', 'R.C.B.', '.R.B..', '..B...', '.BC...', 'PP.P..'], colors: 'RCGPBO', groups: 9, longest: 4 },
  { name: 'Fine Tailoring', rows: ['P.R..G', '.PC.G.', 'R.CG.R', '..G...', '.GC.P.', 'G.R..P'], colors: 'RCGPBO', groups: 10, longest: 4 },
  { name: 'Heirloom', rows: ['O.P...G', '.OP..G.', 'R...G.R', '.R.G.R.', '..G.C..', '.G..C..', 'G.P...O'], colors: 'RCGPBO', groups: 12, longest: 5 },
  { name: 'Masterpiece', rows: ['R.P.B.G', '.RPB.G.', 'C.R...C', '.G.O...', 'G.B.O.G', '.BP..O.', 'B.R.R.G'], colors: 'RCGPBO', groups: 14, longest: 5 },
];

export const TOTAL_LEVELS = STAGES.length * RULES.levelsPerStage;
