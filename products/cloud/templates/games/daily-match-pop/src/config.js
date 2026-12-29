export const SIZE = 7
export const POINTS = 15
export const TIMING = { swap: 0.16, clear: 0.19, fall: 0.29, shuffle: 0.32, hint: 5 }

export const CANDIES = [
  { name: 'Strawberry', light: '#ffb1dc', mid: '#ff4c9f', dark: '#a21165', shape: 'round' },
  { name: 'Lemon', light: '#fff9af', mid: '#ffcb3d', dark: '#ba6210', shape: 'diamond' },
  { name: 'Mint', light: '#e6ff9c', mid: '#a5e63a', dark: '#3f901e', shape: 'square' },
  { name: 'Blueberry', light: '#b5fbff', mid: '#43ccff', dark: '#1664c1', shape: 'drop' },
  { name: 'Grape', light: '#edcaff', mid: '#bd77ff', dark: '#6921bf', shape: 'hex' },
  { name: 'Peach', light: '#ffe0b2', mid: '#ff8159', dark: '#bb382e', shape: 'heart' },
]

// The opening motifs fit snugly in the top-left of each seeded board.
export const LEVELS = [
  { name: 'Sugar Rush', seed: 189, moves: 22, colors: 5, opening: ['010', '203'], goals: { score: 1200, candy: { 0: 12 } } },
  { name: 'Lemon Lane', seed: 632, moves: 22, colors: 5, opening: ['121', '314'], goals: { score: 1550, candy: { 1: 16 } } },
  { name: 'Mint Garden', seed: 881, moves: 24, colors: 5, opening: ['232', '120'], goals: { score: 1800, candy: { 2: 15, 4: 12 } } },
  { name: 'Frosted Orchard', seed: 1267, moves: 25, colors: 5, opening: ['303', '431'], frost: ['.......', '..###..', '..#.#..', '..###..'], goals: { score: 1900 } },
  { name: 'Peach Fizz', seed: 2635, moves: 25, colors: 6, opening: ['545', '250'], goals: { score: 2200, candy: { 3: 15, 5: 18 } } },
  { name: 'Grape Parade', seed: 3104, moves: 26, colors: 6, opening: ['414', '542'], frost: ['.......', '...#...', '..###..', '.##.##.', '..###..', '...#...'], goals: { score: 2300, candy: { 4: 15 } } },
  { name: 'Iced Lemonade', seed: 4913, moves: 27, colors: 6, opening: ['151', '012'], frost: ['..###..', '..#.#..', '..###..', '.......', '..###..', '..#.#..', '..###..'], goals: { score: 2500, candy: { 1: 16 } } },
  { name: 'Berry Pop', seed: 5675, moves: 26, colors: 6, opening: ['353', '034'], goals: { score: 3200, candy: { 0: 18, 3: 18, 5: 14 } } },
  { name: 'Sugar Spiral', seed: 6121, moves: 28, colors: 6, opening: ['252', '421'], frost: ['####...', '...#...', '.#.#...', '.#.#...', '.#.###.', '.#.....', '.#####.'], goals: { score: 2800, candy: { 2: 18 } } },
  { name: 'Rainbow Finale', seed: 7268, moves: 29, colors: 6, opening: ['050', '402'], frost: ['...#...', '..###..', '.##.##.', '##...##', '.##.##.', '..###..', '...#...'], goals: { score: 3500, candy: { 0: 20, 4: 20 } } },
]
