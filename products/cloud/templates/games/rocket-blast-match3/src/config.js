export const SIZE = 7;
export const MAX_CASCADE = 30;
export const TIMING = { swap: .16, clear: .28, fall: .30, shuffle: .38 };
export const PALETTE = [
  { light: '#ffabb4', top: '#ff557c', base: '#d82e5e', edge: '#750d48', ink: '#fff0ed', name: 'pink' },
  { light: '#81eaff', top: '#35c9ff', base: '#1978e6', edge: '#154285', ink: '#ebfaff', name: 'blue' },
  { light: '#fff4ab', top: '#ffd655', base: '#e89220', edge: '#935023', ink: '#fff9db', name: 'gold' },
  { light: '#a2ffdc', top: '#3de8a6', base: '#10a47d', edge: '#0b605a', ink: '#e3fff2', name: 'mint' },
  { light: '#edc1ff', top: '#b483ff', base: '#8247db', edge: '#4d258b', ink: '#fff0ff', name: 'violet' },
  { light: '#ffd0a3', top: '#ff9251', base: '#e75b31', edge: '#942d25', ink: '#fff1db', name: 'orange' },
];

// Openings use row strings: digits are tile colors, dots are seeded fills.
// Boosters use [column, row, type, color]. Shield strings use 1 or 2 layers.
export const LEVELS = [
  { name: 'Lift Off', moves: 19, score: 3300, seed: 1814, colors: 5,
    opening: ['.11.1..', '...1...'], boosters: [[4, 4, 'row', 0], [4, 5, 'column', 1]] },
  { name: 'Twin Trails', moves: 19, score: 3000, seed: 2491, colors: 5,
    opening: ['..2....', '..2....', '...2...', '..2....'], collect: [2, 18], boosters: [[5, 4, 'column', 2]] },
  { name: 'Ice Belt', moves: 21, score: 2200, seed: 1021, colors: 5,
    shields: ['.......', '..111..', '.1...1.', '.1...1.', '..111..'], boosters: [[3, 2, 'row', 1]] },
  { name: 'Disco Orbit', moves: 20, score: 3400, seed: 8673, colors: 5,
    opening: ['.......', '22.22..', '..2....'], collect: [3, 19], boosters: [[4, 4, 'disco', 3], [5, 4, 'row', 3]] },
  { name: 'Crater Run', moves: 23, score: 3100, seed: 4204, colors: 5,
    shields: ['.......', '.1...1.', '..121..', '..212..', '..121..', '.1...1.'], boosters: [[3, 3, 'bomb', 0]] },
  { name: 'Solar Flare', moves: 22, score: 4300, seed: 6219, colors: 6,
    shields: ['1.....1', '.1...1.', '..1.1..', '...2...', '..1.1..', '.1...1.', '1.....1'],
    boosters: [[2, 3, 'row', 5], [3, 3, 'bomb', 2]] },
  { name: 'Prism Drift', moves: 23, score: 4200, seed: 3782, colors: 6,
    collect: [4, 28], opening: ['.......', '.44.44.', '...4...'], boosters: [[1, 5, 'disco', 4]] },
  { name: 'Frozen Core', moves: 25, score: 8500, seed: 8327, colors: 6,
    shields: ['..121..', '.1...1.', '1.222.1', '1.212.1', '1.222.1', '.1...1.', '..121..'],
    boosters: [[2, 3, 'bomb', 1], [3, 3, 'bomb', 4]] },
  { name: 'Supernova', moves: 25, score: 5100, seed: 5109, colors: 6,
    shields: ['2.1.1.2', '.1...1.', '1..2..1', '..212..', '1..2..1', '.1...1.', '2.1.1.2'],
    boosters: [[3, 2, 'disco', 0], [3, 3, 'bomb', 5]] },
  { name: 'Final Frontier', moves: 27, score: 6000, seed: 9017, colors: 6,
    collect: [5, 30], shields: ['.1...1.', '1.2.2.1', '.2...2.', '..121..', '.2...2.', '1.2.2.1', '.1...1.'],
    boosters: [[3, 3, 'disco', 5], [4, 3, 'disco', 2]] },
];
