export const TUNING = {
  maxFrame: 0.05,
  gravity: 23,
  settleTime: 0.88,
  platePoints: 150,
  comboPoints: 75,
  spareMovePoints: 25,
};

export const COLORS = {
  plates: [0xf3a32c, 0x25bfa5, 0x388fe3, 0xe76d53, 0xa392ee, 0x79bcd4],
  bolts: [0xffc455, 0x65ddfa, 0xff8960, 0x67e4c1, 0xbba7ff],
  highlight: 0x81f5eb,
};

const mounts = [
  [-1.72,  2.05], [0,  2.05], [1.72,  2.05],
  [-1.72,  0.65], [0,  0.65], [1.72,  0.65],
  [-1.72, -0.75], [0, -0.75], [1.72, -0.75],
  [-1.72, -2.15], [0, -2.15], [1.72, -2.15],
];

// Each plate lists its fasteners along a straight run, including any middle hole.
const blueprints = [
  { name: 'First Shift',    parking: 3, moves: 12, plates: [[0, 2], [0, 3], [2, 6], [6, 10], [7, 11]] },
  { name: 'Bridgework',     parking: 3, moves: 12, plates: [[0, 1, 2], [0, 3], [2, 5, 8], [3, 7], [7, 11], [8, 11]] },
  { name: 'Side Load',      parking: 3, moves: 14, plates: [[0, 3, 6], [2, 4, 6], [0, 4, 8], [5, 8], [6, 9], [9, 10, 11]] },
  { name: 'Cross Brace',    parking: 3, moves: 15, plates: [[0, 1, 2], [1, 4, 7], [2, 4, 6], [0, 4, 8], [6, 9], [8, 11], [10, 11]] },
  { name: 'Over Under',     parking: 3, moves: 17, plates: [[0, 3, 6], [1, 4, 7], [2, 5, 8], [3, 4, 5], [5, 7, 9], [3, 7, 11], [9, 10], [10, 11]] },
  { name: 'Counterweight',  parking: 3, moves: 19, plates: [[0, 1, 2], [0, 4, 8], [2, 4, 6], [1, 4, 7], [3, 4, 5], [6, 7, 8], [6, 9], [8, 11], [9, 10, 11]] },
  { name: 'Switchback',     parking: 3, moves: 18, plates: [[0, 3, 6], [2, 5, 8], [0, 4, 8], [1, 4, 7], [3, 7, 11], [5, 7, 9], [6, 7, 8], [9, 10]] },
  { name: 'Lock Step',      parking: 2, moves: 18, plates: [[0, 1, 2], [0, 3, 6], [2, 5, 8], [3, 4, 5], [6, 7, 8], [3, 7, 11], [5, 7, 9], [9, 10, 11]], open: [4] },
  { name: 'Cold Forge',     parking: 3, moves: 15, plates: [[0, 1, 2], [0, 4, 8], [2, 4, 6], [0, 3, 6], [2, 5, 8], [1, 4, 7], [3, 7, 11], [5, 7, 9], [9, 10, 11], [6, 7, 8]], open: [10] },
  { name: 'Final Assembly', parking: 3, moves: 13, plates: [[0, 1, 2], [0, 4, 8], [2, 4, 6], [0, 3, 6], [2, 5, 8], [3, 4, 5], [1, 4, 7], [3, 7, 11], [5, 7, 9], [9, 10, 11], [6, 7, 8]], open: [4, 10] },
];

export const LEVELS = blueprints.map(({ open = [], parking, plates, ...level }) => {
  const used = [...new Set(plates.flat())].sort((a, b) => a - b);
  const holes = used.map(id => ({ id, x: mounts[id][0], y: mounts[id][1], parking: false }));
  for (let i = 0; i < parking; i++) {
    holes.push({ id: mounts.length + i, x: (i - (parking - 1) / 2) * 1.16, y: -3.18, parking: true });
  }
  return { ...level, holes, plates, bolts: used.filter(id => !open.includes(id)) };
});
