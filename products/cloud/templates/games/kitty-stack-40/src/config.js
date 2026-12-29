export const WIDTH = 390;
export const TILE = 46;
export const STORAGE_SLOT = 'kitty-stack-40.v2';
export const COMBO_WINDOW = 5.5;

export const KINDS = [
  { name: 'Marmalade', form: 'cat', top: '#fff6dc', base: '#ffc777', art: '#efa45c', dark: '#a95e3b' },
  { name: 'Rose yarn', form: 'yarn', top: '#fff0f4', base: '#f6b4cf', art: '#db5689', dark: '#96396b' },
  { name: 'Sky fish', form: 'fish', top: '#ecfbff', base: '#99d8ee', art: '#51aad6', dark: '#30688d' },
  { name: 'Mochi', form: 'cat2', top: '#fffaf3', base: '#ddc9f3', art: '#f8eee9', dark: '#75558c' },
  { name: 'Mint yarn', form: 'yarn', top: '#efffe9', base: '#a9e2bd', art: '#58bb8b', dark: '#377c68' },
  { name: 'Marigold fish', form: 'fish', top: '#fff7da', base: '#f3d46f', art: '#f3ad32', dark: '#95601f' },
  { name: 'Pepper', form: 'cat3', top: '#f0f1ff', base: '#b6b9eb', art: '#8a8bb8', dark: '#535275' },
  { name: 'Jingle bell', form: 'bell', top: '#fff1e7', base: '#f5ad9b', art: '#f28b73', dark: '#a54958' },
];

export const CHAPTERS = [
  { name: 'Sunbeam Meadow', wash: '#cbe9cd', fan: [0, 0] },
  { name: 'Clover Picnic', wash: '#c5e9dd', fan: [-7, 4] },
  { name: 'Peach Blossom', wash: '#f3cbd1', fan: [7, -6] },
  { name: 'Moonlight Garden', wash: '#d8d0f1', fan: [-9, -5] },
];

// Each mask is centered on the mat. Offsets are measured in half-tile steps.
export const LAYOUTS = [
  { name: 'First Paws', layers: [[0, 0, ['xxxxx', 'xxxxx', 'xxxxx']], [0, 1, ['xxx']]] },
  { name: 'Yarn Basket', layers: [[0, 0, ['.xxxx.', 'xxxxxx', 'xxxxxx', '.xxxx.']], [1, 1, ['xxxx', '.xx.']]] },
  { name: 'Window Perch', layers: [[0, 0, ['xx.xx', 'xxxxx', 'xxxxx', 'xx.xx']], [-1, 0, ['xx..', '.xx.', '..xx']], [1, -1, ['xx']]] },
  { name: 'Fish Market', layers: [[0, 0, ['.xxxxx.', 'xxxxxxx', 'xxxxxxx', '.xxxxx.']], [0, 0, ['x...x', 'xxxxx', 'x...x']]] },
  { name: 'Kitten Club', layers: [[0, 0, ['x..x..x', 'xxxxxxx', 'xxxxxxx', 'x..x..x']], [0, 0, ['xx.xx', 'xxxxx', 'xx.xx']], [-1, 0, ['xx']]] },
  { name: 'Garden Gate', layers: [[0, 0, ['..xxx..', '.xxxxx.', 'xxxxxxx', 'xxxxxxx', '.xxxxx.', '..xxx..']], [1, 1, ['.xx.', 'xxxx', '.xx.']], [0, -1, ['xxx']]] },
  { name: 'Catnap Court', layers: [[0, 0, ['xxxxxx', 'xx..xx', 'xxxxxx', 'xxxxxx', 'xx..xx', 'xxxxxx']], [-1, 0, ['xxxx', 'x..x', 'xxxx']], [1, 0, ['xx', 'xx']]] },
  { name: 'Ribbon Run', layers: [[0, 0, ['xx...xx', 'xxxx.xx', '.xxxxx.', 'xx.xxxx', 'xx...xx']], [0, 0, ['xx...', '.xxx.', '...xx']], [-1, 1, ['xxx', 'xxx']], [1, -1, ['xx']]] },
  { name: 'Paw Parade', layers: [[0, 0, ['.xx.xx.', 'xxxxxxx', 'xxxxxxx', '.xxxxx.', '..xxx..']], [1, 1, ['xx.xx', 'xxxxx', '.xxx.']], [-1, -1, ['xxx', 'xxx']], [1, 1, ['xx']]] },
  { name: 'The Cat Tree', layers: [[0, 0, ['.xxxxx.', 'xxxxxxx', 'xxxxxxx', 'xxxxxxx', 'xxxxxxx', '.xxxxx.']], [0, 0, ['.xxx.', 'xxxxx', 'xxxxx', '.xxx.']], [-1, 0, ['xxx', 'xxx', 'xxx']], [1, 1, ['xx', 'xx']]] },
];

export const LEVELS = CHAPTERS.flatMap((chapter, page) => LAYOUTS.map((layout, index) => ({
  ...layout, chapter, page,
  number: page * LAYOUTS.length + index + 1,
  types: Math.min(KINDS.length, 3 + Math.floor((index + 2 * page) / 3) + page),
  capacity: page === 3 ? 6 : 7,
  weave: Math.min(4, 1 + Math.floor(index / 3) + page),
})));
