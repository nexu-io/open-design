export const TAU = Math.PI * 2;
export const STEPS = 16;
export const RADII = [0.28, 0.44, 0.60, 0.76, 0.92];
export const TONES = [0, 3, 5, 7, 10];
export const COLORS = ['#a6f9ff', '#54eafa', '#4abaff', '#9397ff', '#c7a0ff'];

// Targets are [ring, step] pairs. Rings count outwards, steps clockwise from noon.
export const STAGES = [
  { name: 'First Signal', bpm: 72, root: 48, targets: [[1, 0], [3, 8]] },
  { name: 'Moonrise', bpm: 76, root: 50, targets: [[0, 0], [2, 4], [4, 12]] },
  { name: 'Blue Hour', bpm: 80, root: 53, targets: [[1, 0], [2, 6], [3, 8], [4, 14]] },
  { name: 'Parallax', bpm: 84, root: 55, targets: [[0, 0], [4, 2], [2, 7], [1, 10], [3, 14]] },
  { name: 'Twin Moons', bpm: 88, root: 51, targets: [[0, 0], [3, 0], [2, 6], [1, 8], [4, 8], [2, 14]] },
  { name: 'Dark Current', bpm: 92, root: 48, targets: [[0, 0], [2, 3], [1, 5], [4, 6], [3, 10], [2, 13], [4, 15]] },
  { name: 'Glass Belt', bpm: 96, root: 53, targets: [[0, 0], [4, 0], [1, 2], [3, 5], [2, 7], [0, 8], [3, 11], [4, 14]] },
  { name: 'Solar Wind', bpm: 100, root: 57, targets: [[0, 0], [1, 1], [4, 3], [2, 4], [3, 7], [0, 8], [2, 9], [4, 12], [1, 15]] },
  { name: 'Deep Field', bpm: 104, root: 55, targets: [[0, 0], [2, 0], [4, 0], [3, 3], [1, 4], [2, 6], [0, 8], [4, 8], [2, 11], [3, 15]] },
  { name: 'Event Horizon', bpm: 112, root: 48, targets: [[0, 0], [2, 0], [4, 0], [1, 2], [3, 3], [2, 5], [4, 7], [0, 8], [3, 9], [1, 11], [4, 13], [2, 15]] },
];

export const DEMO = [[0, 0], [2, 2], [4, 3], [1, 5], [3, 6], [0, 8], [2, 9], [4, 11], [1, 12], [3, 14]];
