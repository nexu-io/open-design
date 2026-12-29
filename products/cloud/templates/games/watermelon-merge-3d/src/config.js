export const FRUITS = [
  { name: 'Cherry', radius: .28, color: '#e83d63', accent: '#ff9bad', shape: 'cherry' },
  { name: 'Berry', radius: .36, color: '#7055be', accent: '#ab97ef', shape: 'berry' },
  { name: 'Lime', radius: .45, color: '#8bc342', accent: '#d2e674', shape: 'lime' },
  { name: 'Tangerine', radius: .55, color: '#ff9a26', accent: '#ffe08c', shape: 'citrus' },
  { name: 'Peach', radius: .67, color: '#ff9479', accent: '#ffd1a0', shape: 'peach' },
  { name: 'Apple', radius: .79, color: '#ed4350', accent: '#ffb277', shape: 'apple' },
  { name: 'Pear', radius: .92, color: '#bdce48', accent: '#f0e88b', shape: 'pear' },
  { name: 'Pineapple', radius: 1.06, color: '#efb63a', accent: '#ffe582', shape: 'pineapple' },
  { name: 'Honeydew', radius: 1.21, color: '#a2cb74', accent: '#e1e9b1', shape: 'honeydew' },
  { name: 'Watermelon', radius: 1.41, color: '#2e945a', accent: '#85cf64', shape: 'melon' },
];

export const BOARD = { width: 6.4, rim: 6.08, drop: 7.38 };
export const PHYSICS = { gravity: 19, step: 1 / 120, cooldown: .33, overflowTime: 1.35 };

// Starter fruits are listed as [tier, horizontal position]. Each drop pattern repeats.
export const STAGES = [
  { name: 'First Harvest', goal: 3, width: 6.4, limit: 18, drops: [2, 2, 0, 0, 1, 1, 2, 1] },
  { name: 'Citrus Twist', goal: 4, width: 6.3, limit: 22, drops: [2, 1, 2, 1, 1, 0, 2, 1], seeds: [[3, 1.7]] },
  { name: 'Peach Parade', goal: 5, width: 6.25, limit: 24, drops: [3, 2, 1, 3, 2, 0, 1, 2], seeds: [[4, -1.9], [2, 1.7]] },
  { name: 'Apple Alley', goal: 6, width: 6.15, limit: 27, drops: [3, 1, 4, 2, 3, 2, 0, 2, 1], seeds: [[5, 1.7], [4, -.9]] },
  { name: 'Pear Pressure', goal: 7, width: 6, limit: 29, drops: [3, 4, 1, 2, 4, 3, 2, 0, 1], seeds: [[6, -1.75], [5, .25], [3, 1.9]] },
  { name: 'Golden Crown', goal: 8, width: 6.05, limit: 31, drops: [4, 2, 3, 3, 1, 5, 4, 2, 0], seeds: [[7, 1.75], [6, -.1], [5, -1.85]] },
  { name: 'Melon Season', goal: 9, width: 6.2, limit: 34, drops: [4, 5, 2, 3, 1, 5, 4, 3, 0], seeds: [[8, -1.76], [7, .5], [6, 2.13]] },
  { name: 'Orchard Rush', goal: 9, width: 5.9, limit: 23, drops: [5, 4, 3, 5, 2, 6, 4, 1, 0], seeds: [[8, 1.65], [7, -.55], [5, -2.12]] },
  { name: 'High Stack', goal: 9, width: 5.65, limit: 24, rim: 5.48, drops: [5, 4, 3, 4, 2, 5, 6, 1, 0], seeds: [[8, 1.47], [6, -.15], [6, -2.15]] },
  { name: 'Mega Harvest', goal: 9, width: 5.55, limit: 18, rim: 5.18, drops: [4, 3, 2, 5, 3, 4, 2, 4, 5, 1, 0], seeds: [[7, 1.6], [6, -.26], [8, -1.54], [3, 2.02]] },
];
