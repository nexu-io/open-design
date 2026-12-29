export const RULES = {
  stepSeconds: 0.056,
  maxFrameSeconds: 0.05,
  swipePixels: 15,
  sunScore: 100,
  comboBonus: 25,
  finishBonus: 250,
};

export const PALETTE = {
  ink: '#163c32',
  boardTop: '#345e4c',
  boardBottom: '#183d37',
  tileTop: '#e3efb3',
  tileBottom: '#a6bf78',
  tileEdge: '#6b8c60',
  rockTop: '#719182',
  rockBottom: '#507363',
  furLight: '#ffe6a8',
  furMid: '#ffbd63',
  furShade: '#d6713e',
  stripe: '#ef9353',
  sunLight: '#fff5b3',
  sunShade: '#f4a32b',
};

export const DIRECTIONS = {
  up: [0, -1],
  right: [1, 0],
  down: [0, 1],
  left: [-1, 0],
};

// C starts the cat, * marks a sun drop, O is the den, # is stone, and . is grass.
// The direction string is the preview route and deterministic playtest solution.
export const STAGES = [
  ['First Stretch', ['C....#', '#..#*#', '#.*..#', '#..O##'], 'rdldr'],
  ['Clover Steps', ['...*.#', '.##..#', '*#.*.#', '.#*##.', 'C...*O'], 'urdldr'],
  ['The Switchback', ['#...*..', '.*#*...', '..#.O**', '#.#*...', '#C.####'], 'urdlurdl'],
  ['Sunlit Bend', ['##...*.', 'C.*.##.', '.#..*#*', '*##O*..', '...*...'], 'druldrdl'],
  ['Bramble Loop', ['#...*...', '#.####..', '..#..*#.', '#*#*O..*', '#....*#.', '#C#...*.'], 'urdlurdlu'],
  ['Honey Hollow', ['.*...*##', '.#..#.#C', '..*.O..*', '*#...*#.', '..##.##.', '....*...'], 'dlurdlurdr'],
  ['Winding Ferns', ['#.*.*....', '#C##.##..', '#.#####..', '.*..*.*#*', '.##O..*#.', '.....*...'], 'urdlurdl'],
  ['The Green Maze', ['#.....*..', '#..#.##..', 'C*#.*..#.', '..#.*O*#.', '..*....#*', '*######..', '....*....'], 'druldruldr'],
  ['Goldleaf Spiral', ['...*.....#', '.####.##*.', '.#.*...#.C', '.....O*#..', '*#*#*....*', '.#....*...', '.......*..'], 'dlurdlurdlur'],
  ['Home at Last', ['#C...*....', '..*.....#.', '..##*.#*#.', '.##O**#..*', '*.**..#.#.', '.#..*.....', '.....*....'], 'rdlurdluruldl'],
].map(([name, rows, route]) => ({
  name,
  rows,
  route: [...route].map(letter => ({ u: 'up', r: 'right', d: 'down', l: 'left' })[letter]),
}));
