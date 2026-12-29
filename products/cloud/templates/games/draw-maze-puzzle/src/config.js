export const COLORS = [
  { name: 'Honey', light: '#fff3a5', mid: '#ffc554', dark: '#9e521f', symbol: 'diamond' },
  { name: 'Mint', light: '#cbfff3', mid: '#54f2c5', dark: '#177c79', symbol: 'circle' },
  { name: 'Berry', light: '#ffd4ed', mid: '#ff80b7', dark: '#9c386d', symbol: 'heart' },
  { name: 'Sky', light: '#e2ebff', mid: '#8baeff', dark: '#405db1', symbol: 'star' },
  { name: 'Lilac', light: '#f3dcff', mid: '#c99bff', dark: '#7147a0', symbol: 'triangle' },
];

export const RULES = {
  linkPoints: 100, chainPoints: 35, clearPoints: 200, rushSecondPoints: 5,
  maxFrameSeconds: 0.05,
};

// Coordinate pairs are column then row. Routes list corners from character to goal.
// These routes define the endpoints and a known solution. Players can find any valid route.
const BOARDS = [
  ['First Light', 5, 30, '22', ['01 21 20 40', '03 13 14 34 33 43']],
  ['Moonpool', 5, 35, '21 33 34', ['00 40 42 32', '02 12 11 01', '04 24 22']],
  ['Switchback', 6, 43, '11 31 34 45', ['01 00 40 42', '02 32 33 53 51', '14 04 05 25 23 03', '54 44']],
  ['Crosswind', 6, 48, '00 11 24 41 54', ['10 50 52 42', '01 04 14 13 33', '12 32 31', '05 45 43 53']],
  ['Grotto', 7, 55, '01 21 35 45 54 65', ['00 60 62 52', '02 32 31 51', '03 23 25 05 06 36', '33 63 64', '04 14']],
  ['Afterglow', 7, 60, '10 24 42 50 55 64', ['00 01 41 40 30', '02 22 23 33 32', '03 06 36 34 44', '14 15 25', '46 66 65']],
  ['Jewel Bend', 7, 65, '12 30 35 53 60', ['00 20 22 42 41', '01 02 03 43 44', '04 24 26 46 45', '05 15 16 06', '62 52 50 40']],
  ['Night Garden', 8, 75, '20 22 36 44 52 65 76', ['00 10 11 51 50 70 73 63', '01 03 13 14 34', '04 07 47 45 25', '32 42 43 23', '54 74 75']],
  ['Prism Run', 8, 82, '11 24 32 36 55 64 76', ['00 60 63 53 51 31', '01 05 25 27 47 44 34', '12 22 23 43 42', '14 13', '65 67 77']],
  ['The Midnight Maze', 9, 95, '11 20 24 35 46 53 57 73 84', ['00 01 02 42 41 71 70 80 83', '03 43 45 65 64 54', '04 08 48 47 27 25 15', '21 31 30 60', '56 76 75 85 88 58']],
];

const cell = (code, size) => Number(code[1]) * size + Number(code[0]);

function expand(corners, size) {
  const route = [corners[0]];
  for (let i = 1; i < corners.length; i++) {
    let current = route.at(-1);
    const end = corners[i];
    if (current % size !== end % size && Math.floor(current / size) !== Math.floor(end / size)) {
      throw new Error('Route corners must share a row or column.');
    }
    const stride = Math.sign(end - current) * (current % size === end % size ? size : 1);
    while (current !== end) {
      current += stride;
      route.push(current);
    }
  }
  return route;
}

export const LEVELS = BOARDS.map(([name, size, seconds, rocks, routes]) => {
  const solution = routes.map(route => expand(route.split(' ').map(code => cell(code, size)), size));
  const pairs = solution.map(route => ({ start: route[0], goal: route.at(-1) }));
  return { name, size, seconds, walls: new Set(rocks.split(' ').map(code => cell(code, size))), pairs, solution };
});

export const DEMO_LEVEL = {
  ...LEVELS[0],
  walls: new Set([2, 12, 18, 20]),
  pairs: [{ start: 0, goal: 9 }, { start: 5, goal: 23 }, { start: 19, goal: 13 }],
  solution: [[0, 1, 6, 7, 8, 9], [5, 10, 11, 16, 17, 22, 23], [19, 14, 13]],
};
