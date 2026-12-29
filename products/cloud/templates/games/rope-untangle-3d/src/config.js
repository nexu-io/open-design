export const PALETTE = [
  { name: 'Coral', main: 0xf7795f, light: 0xffb28c, dark: 0xc54038 },
  { name: 'Jade', main: 0x31c9a9, light: 0x9ff0c6, dark: 0x168571 },
  { name: 'Gold', main: 0xf0b755, light: 0xffe1a1, dark: 0xb57225 },
  { name: 'Iris', main: 0xa88ef5, light: 0xe4c6ff, dark: 0x6650b8 },
  { name: 'Sky', main: 0x63b9ef, light: 0xb9e7ff, dark: 0x3478ba },
  { name: 'Rose', main: 0xf279a6, light: 0xffb8d1, dark: 0xb13d70 },
  { name: 'Lime', main: 0xb6ce62, light: 0xf3eea6, dark: 0x67852e },
];

export const BOARD = {
  columns: 5,
  xStep: 0.84,
  zStep: 0.91,
  width: 4.55,
  depth: 4.98,
  ropeY: 0.38,
  liftY: 0.92,
};

export function slotPoint(slot) {
  return {
    x: (slot % BOARD.columns - 2) * BOARD.xStep,
    z: (Math.floor(slot / BOARD.columns) - 2) * BOARD.zStep,
  };
}

// Slot numbers read left to right, starting at the far edge of the board.
// Each pull names an endpoint (two per cord) and an empty socket to scramble into.
// Reversing the pulls supplies a verified route through each authored layout.
const layouts = [
  ['First Loop',       5, [[0,4],[10,14],[20,24]],                    [2,7,12,17,22],          [[1,12],[5,4],[1,24]]],
  ['Cross Stitch',     6, [[0,4],[5,9],[15,19],[20,24]],              [2,12,22],              [[1,12],[7,4],[3,24],[1,9]]],
  ['Sidewinder',       6, [[0,20],[1,21],[3,23],[4,24]],              [5,12,19],              [[1,12],[5,20],[3,23],[1,21],[6,5]]],
  ['Split Ends',       7, [[0,4],[5,9],[10,14],[15,19],[20,24]],      [12,22],                [[9,12],[3,24],[7,9],[9,19],[0,22],[4,0]]],
  ['Brass Weave',      7, [[0,20],[1,21],[2,22],[3,23],[4,24]],      [7,17],                 [[1,7],[9,20],[5,24],[1,22],[2,17],[8,1]]],
  ['Offset Loom',      8, [[0,6],[1,8],[2,4],[10,14],[16,20],[18,24]],[12,22,9],             [[1,12],[7,6],[9,14],[11,20],[1,24],[2,22],[6,1]]],
  ['Bowline',          8, [[0,5],[4,9],[10,15],[14,19],[20,21],[24,23]], [2,12], [[2,12],[11,4],[6,23],[10,14],[7,24],[2,19],[0,2],[8,0]]],
  ['Switchback',       9, [[0,5],[10,16],[1,2],[21,22],[3,4],[23,18],[14,9]], [12,24], [[2,12],[11,10],[10,18],[6,23],[7,21],[2,22],[4,24],[13,1]]],
  ['Double Bind',      9, [[0,5],[4,9],[10,15],[14,19],[20,21],[24,23],[6,8]], [2,22], [[2,22],[11,4],[13,23],[10,8],[3,24],[6,9],[2,14],[5,2],[0,15]]],
  ['Master’s Knot',   10, [[0,5],[10,16],[1,2],[21,22],[3,4],[23,18],[14,9]], [7,24], [[6,7],[10,21],[2,23],[11,10],[12,18],[7,14],[6,22],[5,24],[0,2],[8,0]]],
];

export const LEVELS = layouts.map(([name, moves, pairs, spare, pulls]) => {
  const endpoints = pairs.flat();
  const sockets = [...endpoints, ...spare].sort((a, b) => a - b);
  const solution = pulls.map(([pin, to]) => {
    const from = endpoints[pin];
    if (!sockets.includes(to) || endpoints.includes(to)) throw Error('Invalid pull in ' + name);
    endpoints[pin] = to;
    return { pin, to: from };
  }).reverse();
  return { name, moves, endpoints, sockets, solution };
});
