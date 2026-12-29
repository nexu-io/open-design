export const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const FILES = 'abcdefgh';
export const PIECE_NAMES = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' };
export const VALUES = { p: 100, n: 320, b: 335, r: 500, q: 930, k: 0 };
export const DIFFICULTIES = [
  { name: 'Novice', depth: 1, variety: 115 },
  { name: 'Club', depth: 2, variety: 38 },
  { name: 'Expert', depth: 3, variety: 10 },
  { name: 'Master', depth: 4, variety: 0 }
];

// Stages use standard FEN so an editor can paste positions from a chess board editor.
export const STAGES = [
  { name: 'The Closing Door', moves: 1, fen: '7k/R7/6K1/8/8/8/8/8 w - - 0 1', hint: 'The king guards the escape squares. Finish with the rook.' },
  { name: 'Ladder Finish', moves: 1, fen: '6k1/1R3ppp/8/8/8/8/8/2R3K1 w - - 0 1', hint: 'Use the open file to reach the back rank.' },
  { name: 'Knight’s Watch', moves: 1, fen: '6rk/6pp/8/4N3/8/8/8/6K1 w - - 0 1', hint: 'The knight already covers a key escape square.' },
  { name: 'The Quiet Step', moves: 2, fen: 'k7/8/8/1K6/8/8/8/3R4 w - - 0 1', hint: 'Move the king before delivering the check.' },
  { name: 'Queen’s Escort', moves: 2, fen: '7k/8/5K2/8/8/8/8/2Q5 w - - 0 1', hint: 'Use the queen to limit the king’s replies.' },
  { name: 'Promotion Race', moves: 2, fen: '8/k1P5/2K5/8/8/8/8/8 w - - 0 1', hint: 'Give the pawn a new role on the eighth rank.' },
  { name: 'Seventh Rank', moves: 3, fen: '8/8/6k1/8/5K2/8/5R2/R7 w - - 0 1', hint: 'The two rooks can cut off entire ranks.' },
  { name: 'Corner Campaign', moves: 3, fen: '8/8/8/8/8/3K4/7R/k7 w - - 0 1', hint: 'Keep the rook out of the king’s reach as you close in.' },
  { name: 'Royal Pursuit', moves: 4, fen: '8/7p/5K2/8/8/8/5Q2/k7 w - - 0 1', hint: 'Close the net before the opposing pawn can help.' },
  { name: 'Final Position', moves: 4, fen: '8/8/2K2k2/8/6Q1/8/8/8 w - - 0 1', hint: 'Restrict the king’s space, then bring your own king forward.' }
];

export const TIMING = { maxFrame: 0.05, aiDelay: 0.40, move: 0.22, reducedMove: 0.08 };
export const PALETTE = {
  night: '#081b19', shadow: '#061513', teal: '#153c36', gold: '#edc98b', goldDark: '#84532c',
  light: ['#92aaa0', '#728f83'], dark: ['#32584d', '#25453d'],
  ivory: ['#fff7da', '#eacda0', '#9f714c'], ebony: ['#749a8a', '#254c42', '#0b2421'],
  selection: '#f9d78d', last: '#ffc964', danger: '#fd826d', text: '#edf4e8'
};
