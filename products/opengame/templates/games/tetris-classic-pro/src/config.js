export const FIELD = { columns: 9, rows: 18, lockTime: 0.38, lockResets: 7 };
export const RULES = { softDrop: 0.044, minGravity: 0.12, endlessGravity: 0.82, linesPerRank: 8 };
export const COLORS = {
  I: '#5be6f6', J: '#7392ff', L: '#ffad64', O: '#ffde75',
  S: '#77e9ba', T: '#c594ff', Z: '#ff7eaa',
};
export const PIECES = {
  I: ['....', 'IIII', '....', '....'],
  J: ['J..', 'JJJ', '...'],
  L: ['..L', 'LLL', '...'],
  O: ['OO', 'OO'],
  S: ['.SS', 'SS.', '...'],
  T: ['.T.', 'TTT', '...'],
  Z: ['ZZ.', '.ZZ', '...'],
};

// Each row runs left to right. Dots are gaps. Listed rows sit at the bottom.
export const STAGES = [
  { name: 'First Light', goal: 4, gravity: 0.88, rows: [] },
  { name: 'Low Orbit', goal: 5, gravity: 0.79, rows: ['SS...JJJJ'] },
  { name: 'Afterglow', goal: 6, gravity: 0.70, rows: ['...TTTZZZ', 'SS..TT.ZZ'] },
  { name: 'Daybreak', goal: 7, gravity: 0.62, rows: ['LLL...OOO', 'LL..J.OOO'] },
  { name: 'Crosswind', goal: 8, gravity: 0.53, rows: ['.TT.JJJ..', '.TT.SSJZZ', '.TT.SSJZZ'] },
  { name: 'Blue Hour', goal: 9, gravity: 0.45, rows: ['III...OOO', 'JII...OOO', 'JJ..TT.OO'] },
  { name: 'Refraction', goal: 10, gravity: 0.38, rows: ['ZZ..LLL..', 'ZZ..LLOOO', 'ZZ..LLOOO', 'SS...OOOO'] },
  { name: 'Solar Tide', goal: 11, gravity: 0.31, rows: ['TTT..SS..', 'TTT..SSJL', 'IIT..SSJL', 'IIT..ZZJL'] },
  { name: 'Violet Shift', goal: 12, gravity: 0.25, rows: ['...LL...T', '.O.LL..TT', '.O..LJJTT', '.O..LJJSS', '.O..LJJSS'] },
  { name: 'Full Spectrum', goal: 14, gravity: 0.19, rows: ['L..TT.S..', 'LL.TT.SS.', 'LL.TT.IS.', 'LL.ZZ.ISJ', 'OO.ZZ.ISJ', 'OO.ZZ.ISJ'] },
];
