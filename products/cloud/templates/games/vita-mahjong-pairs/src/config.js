export const RULES = {
  pairPoints: 100,
  comboPoints: 35,
  comboWindow: 4.5,
  hintDuration: 2.6,
  shuffleLimit: 3,
  maxFrame: 0.05,
  pixelRatio: 2,
};

export const PALETTE = {
  jade: '#153e38',
  deepJade: '#0b2826',
  felt: '#245a4d',
  gold: '#e8c783',
  ivory: '#fff8df',
  cream: '#f5e5ba',
  ink: '#202b42',
  vermilion: '#a52f35',
  bamboo: '#236c58',
};

export const FACES = [
  ...Array.from({ length: 9 }, (_, i) => ({ suit: 'dots', value: i + 1 })),
  ...Array.from({ length: 9 }, (_, i) => ({ suit: 'bamboo', value: i + 1 })),
  ...Array.from('一二三四五六七八九', (value) => ({ suit: 'characters', value })),
  ...Array.from('東南西北中發白', (value) => ({ suit: 'honor', value })),
];

// Each layer is [horizontal offset, vertical offset, ...rows]. X places a tile.
export const LEVELS = [
  { name: 'Lotus Court', layers: [[0, 0, '.XXXX.', 'XXXXXX', 'XXXXXX', '.XXXX.'], [2, 1, 'XX', 'XX']] },
  { name: 'Jade Steps', layers: [[0, 0, '..XXXX..', '.XXXXXX.', 'XXXXXXXX', '.XXXXXX.', '..XXXX..'], [2, 1, 'XXXX', 'XXXX', 'XXXX'], [3, 2, 'XX']] },
  { name: 'Moon Gate', layers: [[0, 0, '.XXXXXX.', 'XXX..XXX', 'XX....XX', 'XXX..XXX', '.XXXXXX.'], [0.5, 0.5, 'XX...XX', 'X.....X', 'X.....X', 'XX...XX'], [0.5, 0.5, 'X.....X']] },
  { name: 'Twin Pavilions', layers: [[0, 0, 'XXX...XXX', 'XXXX.XXXX', 'XXXXXXXXX', 'XXXX.XXXX', 'XXX...XXX', '....X....'], [0, 1, 'XXX...XXX', 'XXX...XXX', 'XXX...XXX'], [0.5, 1.5, 'XX....XX', 'XX....XX']] },
  { name: 'Silk Bridge', layers: [[0, 0, 'XX......XX', 'XXXX..XXXX', '.XXXXXXXX.', '.XXXXXXXX.', 'XXXX..XXXX', 'XX......XX'], [1, 1, 'XX....XX', 'XXXXXXXX', 'XXXXXXXX', 'XX....XX'], [3.5, 2, 'XXX', 'XXX'], [4, 2.5, 'XX']] },
  { name: 'Peony Terrace', layers: [[0, 0, '..XXXX..', '.XXXXXX.', 'XXXXXXXX', 'XXXXXXXX', '.XXXXXX.', '..XXXX..'], [1, 1, 'XXXXXX', 'XXXXXX', 'XXXXXX', 'XXXXXX'], [2, 1.5, 'XXXX', 'XXXX', 'XXXX'], [3, 2, 'XX', 'XX']] },
  { name: 'Crane Wings', layers: [[0, 0, 'XX........XX', 'XXXX....XXXX', '.XXXXXXXXXX.', '..XXXXXXXX..', '...XXXXXX...', '....XXXX....'], [1, 1, 'XXX....XXX', '.XXXXXXXX.', '..XXXXXX..', '...XXXX...'], [3, 2, 'XXXXXX', '.XXXX.'], [4, 2.5, 'XXXX']] },
  { name: 'Lantern Lane', layers: [[0, 0, 'XXX.XX.XXX', 'XXXXXXXXXX', '.XXXXXXXX.', '.XXXXXXXX.', 'XXXXXXXXXX', 'XXX.XX.XXX'], [0.5, 0.5, 'XX..X..XX', 'XXX.X.XXX', '...XX....', 'XXX.X.XXX', 'XX..X..XX'], [1, 1, 'XX....XX', '...XX...', '...XX...', 'XX....XX'], [4, 2, 'XX']] },
  { name: 'Cloud Palace', layers: [[0, 0, '..XXXXXX..', '.XXXXXXXX.', 'XXXXXXXXXX', 'XXXXXXXXXX', '.XXXXXXXX.', '..XXXXXX..'], [1, 0.5, '..XXXX..', 'XXXXXXXX', 'XXXXXXXX', 'XXXXXXXX', '..XXXX..'], [2, 1, 'XXXXXX', 'XXXXXX', 'XXXXXX', 'XXXXXX'], [3, 1.5, 'XXXX', 'XXXX', 'XXXX'], [4, 2, 'XX', 'XX']] },
  { name: 'Imperial Garden', layers: [[0, 0, '..XXXXXXXX..', '.XXXXXXXXXX.', 'XXXXXXXXXXXX', 'XXXXXXXXXXXX', '.XXXXXXXXXX.', '..XXXXXXXX..'], [1, 0.5, 'XX.XXXX.XX', 'XXXXXXXXXX', 'XXXXXXXXXX', 'XXXXXXXXXX', 'XX.XXXX.XX'], [2, 1, '.XXXXXX.', 'XXXXXXXX', 'XXXXXXXX', '.XXXXXX.'], [3, 1.5, 'XXXXXX', 'XXXXXX', 'XXXXXX'], [4.5, 2, 'XXX', 'XXX'], [5, 2.5, 'XX']] },
];
