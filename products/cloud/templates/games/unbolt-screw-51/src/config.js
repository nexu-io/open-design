export const WIDTH = 360;
export const HEIGHT = 640;
export const PARK_START = 20;
export const HIT_RADIUS = 24;
export const MAX_STEP = 0.05;

export const SOCKETS = [
  ...Array.from({ length: PARK_START }, (_, index) => ({
    x: 66 + (index % 4) * 76,
    y: 182 + Math.floor(index / 4) * 69,
  })),
  ...Array.from({ length: 4 }, (_, index) => ({ x: 66 + index * 76, y: 539 })),
];

export const METALS = [
  { light: '#b4fff0', mid: '#33bdab', edge: '#106260', dark: '#103c44' },
  { light: '#ffe19c', mid: '#ed9b42', edge: '#a34f29', dark: '#673623' },
  { light: '#bfdcff', mid: '#5b8ed9', edge: '#3e528e', dark: '#24375c' },
  { light: '#ffd0d9', mid: '#d36d83', edge: '#963c5d', dark: '#582e4d' },
  { light: '#e7f4b4', mid: '#a9bc58', edge: '#596b32', dark: '#374829' },
  { light: '#ddd0ff', mid: '#a98ad8', edge: '#6b50a1', dark: '#473365' },
];

// Socket indices run left to right from the top of the jig. Indices 20–23 are parking.
// Each plate is drawn and pinned in the order listed. Shared sockets pin every plate at that joint.
// Each case is [enabled parking sockets, initially empty sockets, move allowance].
const CHAPTERS = [
  { name: 'First Turn', plates: [[4, 5], [9, 10], [14, 15]],
    cases: [[2, [20, 21], 13], [2, [4, 20], 12], [2, [9, 21], 12], [3, [5, 10, 14], 11], [2, [10, 15], 12]] },
  { name: 'Brass Loom', plates: [[1, 5], [5, 6], [6, 10], [10, 9], [9, 13]],
    cases: [[2, [20, 21], 12], [2, [1, 20], 11], [2, [6, 21], 12], [2, [5, 13], 11], [2, [6, 9], 11]] },
  { name: 'Cross Brace', plates: [[0, 5, 10], [5, 6], [3, 6, 9], [9, 13], [10, 14]],
    cases: [[3, [20, 21, 22], 13], [3, [5, 21, 22], 12], [3, [0, 9, 22], 12], [3, [5, 9, 14], 13], [3, [0, 6, 14], 12]] },
  { name: 'Switchback', plates: [[0, 1, 5], [5, 9, 10], [3, 7, 6], [6, 10, 14], [12, 13, 14]],
    cases: [[3, [20, 21, 22], 16], [3, [5, 21, 22], 15], [3, [1, 10, 22], 15], [3, [0, 9, 14], 15], [3, [3, 10, 14], 14]] },
  { name: 'Twin Gears', plates: [[0, 4, 5], [1, 5, 6], [2, 6, 7], [7, 11, 15], [10, 11], [13, 14, 15]],
    cases: [[3, [20, 21, 22], 16], [3, [6, 21, 22], 16], [3, [4, 11, 22], 15], [3, [0, 2, 14], 15], [3, [5, 10, 14], 15]] },
  { name: 'Trestle', plates: [[0, 5, 10], [3, 6, 9], [4, 5, 6, 7], [8, 9, 10, 11], [9, 13, 17], [10, 14, 18]],
    cases: [[4, [20, 21, 22, 23], 17], [4, [5, 21, 22, 23], 17], [4, [0, 9, 22, 23], 17], [3, [4, 9, 18, 22], 16], [3, [5, 7, 10, 13], 15]] },
  { name: 'Gatework', plates: [[0, 1, 5], [2, 3, 7], [5, 6, 7], [4, 8, 12], [7, 11, 15], [12, 13, 14, 15], [6, 10, 14]],
    cases: [[4, [20, 21, 22, 23], 17], [4, [7, 21, 22, 23], 16], [4, [1, 12, 22, 23], 16], [3, [0, 6, 13, 22], 16], [3, [4, 7, 10, 15], 15]] },
  { name: 'Pinwheel', plates: [[0, 1, 2, 3], [2, 6, 10], [3, 7, 11, 15], [1, 5, 9, 13], [13, 14, 15], [4, 5, 6, 7], [8, 9, 10, 11]],
    cases: [[4, [20, 21, 22, 23], 22], [4, [2, 21, 22, 23], 21], [4, [3, 6, 22, 23], 20], [3, [1, 7, 11, 22], 20], [3, [0, 4, 10, 15], 19]] },
  { name: 'Deadlock', plates: [[0, 5, 10, 15], [3, 6, 9, 12], [4, 5, 6, 7], [8, 9, 10, 11], [4, 8, 12, 16], [7, 11, 15, 19], [16, 17, 18, 19]],
    cases: [[4, [20, 21, 22, 23], 23], [4, [5, 21, 22, 23], 22], [4, [3, 16, 22, 23], 22], [3, [4, 10, 17, 22], 22], [3, [0, 6, 9, 18], 20]] },
  { name: 'Master Jig', plates: [[0, 1, 2, 3], [0, 4, 8, 12], [3, 7, 11, 15], [12, 16, 17, 18], [15, 19, 18], [4, 5, 6, 7], [8, 9, 10, 11], [5, 9, 13, 17], [6, 10, 14, 18], [12, 13, 14, 15]],
    cases: [[4, [20, 21, 22, 23], 30], [4, [3, 21, 22, 23], 29], [4, [5, 18, 22, 23], 29], [3, [4, 11, 18, 22], 29], [3, [1, 7, 10, 16], 29], [2, [0, 6, 12, 18], 27]] },
];

const bit = (index) => 1 << index;
export const socketMask = (indices) => indices.reduce((mask, index) => mask | bit(index), 0);

export const LEVELS = [];
export const STAGES = CHAPTERS.map(({ name, plates, cases }, stage) => {
  const first = LEVELS.length;
  const joints = [...new Set(plates.flat())].sort((a, b) => a - b);
  for (const [parking, empty, limit] of cases) {
    const sockets = [...joints, ...Array.from({ length: parking }, (_, index) => PARK_START + index)];
    const available = socketMask(sockets);
    LEVELS.push({
      name, stage, limit, plates, sockets, available,
      initial: available & ~socketMask(empty),
      masks: plates.map(socketMask),
    });
  }
  return { name, first, count: cases.length };
});
