export const SIZE = 15;
export const HUMAN = 1;
export const AI = 2;
export const MAX_STEP = 0.05;
export const THINK_TIME = 0.32;
export const AXES = [[1, 0], [0, 1], [1, 1], [1, -1]];
export const PALETTE = {
  dusk: '#2a1a16',
  night: '#100d10',
  maple: ['#f3ca8c', '#cb8d51', '#e8b575', '#b77341'],
  rim: ['#8e4c34', '#402019'],
  grid: '#623c2b',
  ink: ['#827982', '#363038', '#18161b', '#08080b'],
  pearl: ['#fff9e9', '#f1dfc9', '#c0a28c', '#88706a'],
  gold: '#ffd99a',
  coral: '#f58b69',
};

// Opening stones use [column, row, side], counted from zero.
export const STAGES = [
  { name: 'First Light', rank: 'Beginner', hint: 'Build a line with both ends open.', depth: 0, width: 5, defense: 0.83, opening: [] },
  { name: 'Crossing Paths', rank: 'Beginner', hint: 'Extend through the center before spreading out.', depth: 0, width: 5, defense: 0.96, opening: [[7, 7, HUMAN], [8, 8, AI]] },
  { name: 'Open Sky', rank: 'Apprentice', hint: 'Look for three stones with room at both ends.', depth: 1, width: 5, defense: 0.96, opening: [[7, 7, HUMAN], [8, 7, AI], [7, 8, HUMAN], [8, 6, AI]] },
  { name: 'Sidewind', rank: 'Apprentice', hint: 'A diagonal can turn a quiet move into a threat.', depth: 1, width: 6, defense: 1.04, opening: [[5, 8, HUMAN], [6, 7, AI], [7, 8, HUMAN], [7, 6, AI]] },
  { name: 'Hidden Fork', rank: 'Challenger', hint: 'Make two open threes on the same move.', depth: 1, width: 7, defense: 1.1, opening: [[6, 7, HUMAN], [10, 6, AI], [7, 6, HUMAN], [9, 8, AI], [8, 7, HUMAN], [11, 7, AI], [7, 8, HUMAN], [10, 9, AI]] },
  { name: 'Quiet Defense', rank: 'Challenger', hint: 'Close the opponent’s three before it can grow.', depth: 1, width: 8, defense: 1.17, opening: [[6, 6, HUMAN], [7, 7, AI], [7, 6, HUMAN], [8, 7, AI], [9, 8, HUMAN], [9, 7, AI]] },
  { name: 'Twin Rivers', rank: 'Expert', hint: 'Find an intersection that connects two plans.', depth: 2, width: 7, defense: 1.15, opening: [[6, 7, HUMAN], [7, 7, AI], [8, 7, HUMAN], [8, 8, AI], [7, 5, HUMAN], [6, 8, AI]] },
  { name: 'Turning Tide', rank: 'Expert', hint: 'A forcing move can buy time to defend.', depth: 2, width: 8, defense: 1.22, opening: [[6, 7, HUMAN], [7, 7, AI], [7, 8, HUMAN], [8, 8, AI], [8, 9, HUMAN], [6, 6, AI], [5, 7, HUMAN], [10, 10, AI]] },
  { name: 'Ember Line', rank: 'Master', hint: 'Check both ends of every four before you play.', depth: 2, width: 10, defense: 1.26, opening: [[5, 7, HUMAN], [7, 7, AI], [6, 8, HUMAN], [8, 7, AI], [7, 9, HUMAN], [8, 8, AI], [9, 8, HUMAN], [10, 7, AI]] },
  { name: 'The Final Stone', rank: 'Grandmaster', hint: 'Read the reply, then find your second threat.', depth: 2, width: 12, defense: 1.32, opening: [[6, 6, HUMAN], [7, 7, AI], [7, 6, HUMAN], [8, 8, AI], [6, 8, HUMAN], [8, 7, AI], [9, 7, HUMAN], [7, 9, AI], [5, 9, HUMAN], [9, 10, AI]] },
];
