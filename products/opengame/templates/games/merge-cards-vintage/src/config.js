export const VIEW = { width: 390, height: 800 };
export const TABLE = { x: 29, y: 263, size: 4, slot: 76, gap: 9 };
export const HAND = { x: 75, y: 635, width: 65, height: 88 };
export const PALETTE = {
  gold: '#e9bd76',
  cream: '#fff0d0',
  muted: '#c4b69a',
  felt: '#15352c',
};

const stage = (name, target, hand, seeds, blocked = []) => ({ name, target, hand, seeds, blocked });

// Seeds are [cell index, card rank], counted from the top left.
export const LEVELS = [
  stage('First Deal', 4, [1, 1, 2, 1, 2, 1, 1, 2], [[5, 1], [6, 2], [8, 2], [10, 3]]),
  stage('Copper Club', 5, [1, 2, 1, 2, 1, 2, 1, 1, 2], [[4, 1], [5, 2], [9, 3], [14, 4]]),
  stage('Velvet Room', 5, [2, 1, 1, 2, 1, 2, 1, 2], [[1, 2], [6, 3], [11, 4], [12, 1]], [0, 15]),
  stage('Gilded Edge', 6, [1, 2, 1, 2, 1, 2, 2, 1, 1, 2], [[4, 1], [6, 2], [9, 3], [10, 4], [15, 5]], [0, 3]),
  stage('The Red Salon', 6, [2, 3, 1, 2, 2, 1, 1, 1, 1], [[1, 2], [8, 3], [7, 4], [12, 1], [13, 5]], [4, 11]),
  stage('House of Clubs', 7, [2, 1, 3, 1, 1, 2, 3, 1, 2, 1, 2], [[4, 2], [5, 1], [7, 3], [9, 4], [11, 5], [14, 6]], [0, 8]),
  stage('The Long Table', 7, [2, 1, 1, 2, 3, 1, 2, 1, 3, 2], [[1, 4], [4, 1], [5, 5], [7, 2], [10, 3], [13, 6]], [0, 6, 12]),
  stage('Royal Reserve', 7, [1, 1, 2, 1, 2, 1, 2, 3, 3], [[1, 4], [3, 2], [4, 3], [7, 5], [2, 1], [10, 6]], [0, 6, 12]),
  stage('Midnight Deal', 8, [1, 2, 1, 1, 2, 1, 2, 3, 1, 2], [[1, 5], [3, 3], [4, 6], [6, 7], [9, 2], [11, 2], [13, 3], [15, 1]], [0, 7, 14]),
  stage('The Grand Table', 8, [2, 2, 1, 2, 1, 3, 1, 2, 3, 1], [[6, 5], [12, 3], [4, 1], [5, 2], [7, 4], [11, 6], [14, 7]], [0, 8, 15]),
];

export const FIRST_DEAL_HINT = 9;
