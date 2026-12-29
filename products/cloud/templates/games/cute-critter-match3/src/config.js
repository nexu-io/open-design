export const SIZE = 7;
export const TIMING = { swap: .17, clear: .27, fall: .29, shuffle: .43, hint: 4.6 };
export const POINTS = { tile: 60, clover: 110 };
export const CRITTERS = [
  { name: 'Bunnies', light: '#fff3f6', body: '#ffaabb', shade: '#db5e87' },
  { name: 'Kittens', light: '#fff2c0', body: '#ffca75', shade: '#d88742' },
  { name: 'Frogs', light: '#f4ffd0', body: '#bbdf73', shade: '#6ba547' },
  { name: 'Pups', light: '#edffff', body: '#9ddbe9', shade: '#548cbc' },
  { name: 'Bears', light: '#fff0ff', body: '#c5adf2', shade: '#8b66c4' },
  { name: 'Chicks', light: '#fff3dc', body: '#ffae86', shade: '#dc7160' },
];

// Opening slots are [row, column, critter]. The intro swap uses flat board indices.
export const LEVELS = [
  { name: 'Daisy Gate', moves: 19, kinds: 5, goals: { 0: 14 },
    intro: [24, 17], opening: [[2, 1, 0], [2, 2, 0], [2, 3, 1], [3, 3, 0]] },
  { name: 'Peach Orchard', moves: 20, kinds: 5, goals: { 1: 15, 4: 12 },
    intro: [31, 24], opening: [[3, 1, 1], [3, 2, 1], [3, 3, 2], [3, 4, 1], [4, 3, 1]] },
  { name: 'Pond Picnic', moves: 22, kinds: 5, goals: { 2: 16, clover: 6 },
    clover: [16, 17, 18, 30, 31, 32], intro: [24, 17], opening: [[2, 2, 2], [2, 3, 3], [2, 4, 2], [3, 3, 2]] },
  { name: 'Honey Hill', moves: 21, kinds: 6, goals: { 5: 13, 0: 14 },
    intro: [23, 22], opening: [[1, 1, 5], [2, 1, 5], [3, 1, 0], [4, 1, 5], [5, 1, 5], [3, 2, 5]] },
  { name: 'Clover Crossing', moves: 24, kinds: 6, goals: { 3: 17, clover: 9 },
    clover: [3, 10, 17, 21, 22, 23, 24, 25, 31], intro: [17, 24], opening: [[3, 1, 3], [3, 2, 3], [3, 3, 0], [3, 4, 3], [2, 3, 3]] },
  { name: 'Lavender Lane', moves: 22, kinds: 6, goals: { 4: 20, 1: 17 },
    intro: [26, 25], opening: [[1, 4, 4], [2, 4, 4], [3, 4, 1], [4, 4, 4], [3, 5, 4]] },
  { name: 'Brook Bend', moves: 24, kinds: 6, goals: { 2: 19, clover: 12 },
    clover: [7, 8, 9, 10, 11, 16, 21, 25, 30, 37, 38, 39], intro: [16, 9], opening: [[1, 0, 2], [1, 1, 2], [1, 2, 3], [1, 3, 2], [1, 4, 2], [2, 2, 2]] },
  { name: 'Sunbeam Steps', moves: 23, kinds: 6, goals: { 5: 21, 3: 19 },
    intro: [38, 39], opening: [[3, 4, 5], [4, 4, 5], [5, 4, 2], [6, 4, 5], [5, 3, 5]] },
  { name: 'Petal Parade', moves: 26, kinds: 6, goals: { 0: 23, clover: 15 },
    clover: [1, 2, 3, 4, 5, 8, 12, 15, 17, 19, 23, 25, 31, 38, 45], intro: [10, 3], opening: [[0, 1, 0], [0, 2, 0], [0, 3, 3], [0, 4, 0], [0, 5, 0], [1, 3, 0]] },
  { name: 'Meadow Jubilee', moves: 27, kinds: 6, goals: { 4: 24, 5: 20, clover: 13 },
    clover: [0, 6, 8, 12, 16, 17, 18, 22, 24, 26, 32, 36, 46], intro: [25, 18], opening: [[2, 2, 4], [2, 3, 4], [2, 4, 5], [2, 5, 4], [2, 6, 4], [3, 4, 4]] },
];
