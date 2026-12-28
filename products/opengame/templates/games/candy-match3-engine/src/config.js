export const SIZE = 8;
export const POINTS = 60;
export const MOTION = { swap: .17, clear: .23, fall: .35, hint: 5, maxStep: .04 };

export const CANDIES = [
  { light: '#ffb8d0', face: '#fa568f', dark: '#a32361', ink: '#810f49', shape: 'heart' },
  { light: '#ffe99a', face: '#ffb539', dark: '#c36319', ink: '#99400b', shape: 'drop' },
  { light: '#b1faff', face: '#42cedd', dark: '#197aab', ink: '#045987', shape: 'diamond' },
  { light: '#e7c4ff', face: '#b179f4', dark: '#6036ab', ink: '#442183', shape: 'flower' },
  { light: '#e0ff9a', face: '#85d65e', dark: '#399059', ink: '#17623e', shape: 'bean' },
  { light: '#ffd0a1', face: '#ff815c', dark: '#bc3f45', ink: '#8c2534', shape: 'pillow' },
];

// # marks a cutout, + a glazed cell, and * a double-glazed cell.
export const LEVELS = [
  { name: 'First Batch', moves: 18, goal: 2100, colors: 5, seed: 705, opening: true },
  { name: 'Berry Swirl', moves: 18, goal: 2900, colors: 5, seed: 552, pattern: ['........', '........', '..+..+..', '...++...', '...++...', '..+..+..'] },
  { name: 'Lemon Lozenge', moves: 19, goal: 3200, colors: 5, seed: 885, pattern: ['#......#', '........', '...++...', '..++++..', '..++++..', '...++...', '........', '#......#'] },
  { name: 'Mint Ribbon', moves: 20, goal: 3600, colors: 5, seed: 119, pattern: ['...##...', '..+..+..', '..+..+..', '...++...', '...++...', '..+..+..', '..+..+..', '...##...'] },
  { name: 'Peach Pop', moves: 22, goal: 4200, colors: 6, seed: 555, pattern: ['#......#', '..+..+..', '.+....+.', '...**...', '...**...', '.+....+.', '..+..+..', '#......#'] },
  { name: 'Sugar Garden', moves: 23, goal: 4800, colors: 6, seed: 765, pattern: ['##....##', '...++...', '..+**+..', '.+....+.', '.+....+.', '..+**+..', '...++...', '##....##'] },
  { name: 'Taffy Twist', moves: 23, goal: 5200, colors: 6, seed: 229, pattern: ['...##...', '..++....', '.+*+....', '...++...', '...++...', '....+*+.', '....++..', '...##...'] },
  { name: 'Bonbon Box', moves: 25, goal: 5800, colors: 6, seed: 918, pattern: ['#......#', '.+++.+..', '.+.*.+..', '.+..*+..', '..+*..+.', '..+.*.+.', '..+.+++.', '#......#'] },
  { name: 'Crystal Crunch', moves: 26, goal: 6400, colors: 6, seed: 182, pattern: ['#..++..#', '..+*++..', '.++..++.', '+*.##.++', '++.##.*+', '.++..++.', '..++*+..', '#..++..#'] },
  { name: 'Grand Patisserie', moves: 28, goal: 7200, colors: 6, seed: 647, pattern: ['##.++.##', '..++++..', '.+*++*+.', '++*##*++', '++*##*++', '.+*++*+.', '..++++..', '##.++.##'] },
];
