export const BOARD = {
  traySize: 7,
  tileWidth: 0.94,
  tileLength: 1.16,
  tileHeight: 0.34,
  columnStep: 1.03,
  rowStep: 1.04,
  matchScore: 300,
  completionBonus: 500,
};

export const INKS = {
  red: '#aa3128',
  green: '#18644b',
  blue: '#24466f',
  gold: '#b27630',
  ivory: '#fff5d9',
  jade: '#227b58',
};

export const FACES = [
  { suit: 'bamboo', value: 2, label: 'Two bamboo' },
  { suit: 'circles', value: 3, label: 'Three circles' },
  { suit: 'characters', value: '伍', label: 'Five characters' },
  { suit: 'dragon', value: '中', ink: 'red', label: 'Red dragon' },
  { suit: 'dragon', value: '發', ink: 'green', label: 'Green dragon' },
  { suit: 'flower', value: 'plum', ink: 'red', label: 'Plum blossom' },
  { suit: 'wind', value: '東', label: 'East wind' },
  { suit: 'dragon', value: 'white', ink: 'blue', label: 'White dragon' },
  { suit: 'circles', value: 5, label: 'Five circles' },
  { suit: 'bamboo', value: 4, label: 'Four bamboo' },
  { suit: 'wind', value: '西', label: 'West wind' },
  { suit: 'flower', value: 'orchid', ink: 'blue', label: 'Orchid' },
  { suit: 'characters', value: '九', label: 'Nine characters' },
  { suit: 'wind', value: '南', label: 'South wind' },
  { suit: 'bamboo', value: 6, label: 'Six bamboo' },
  { suit: 'circles', value: 7, label: 'Seven circles' },
  { suit: 'wind', value: '北', label: 'North wind' },
  { suit: 'flower', value: 'chrysanthemum', ink: 'gold', label: 'Chrysanthemum' },
];

// Each digit is the height of a stack. Zero leaves the table exposed.
export const LEVELS = [
  { name: 'Jade Garden', rows: ['01210', '12121', '11211', '01210'], hidden: 2 },
  { name: 'Plum Path', rows: ['01110', '12221', '12321', '01120'], hidden: 3 },
  { name: 'Moon Gate', rows: ['12221', '21012', '22022', '01310'], hidden: 4 },
  { name: 'Twin Pagodas', rows: ['120021', '330033', '120021', '012210'], hidden: 5 },
  { name: 'Lotus Pool', rows: ['012210', '123321', '230032', '012110'], hidden: 6 },
  { name: 'Silk Road', rows: ['123200', '123320', '012332', '001221'], hidden: 7 },
  { name: 'Dragon Spine', rows: ['002310', '123432', '234220', '012320'], hidden: 8 },
  { name: 'Cloud Terrace', rows: ['123321', '234432', '232232', '011110'], hidden: 9 },
  { name: 'Lantern Court', rows: ['123321', '330033', '333333', '132231'], hidden: 11 },
  { name: 'Ninefold Palace', rows: ['123321', '234432', '234432', '123321'], hidden: 13 },
];

export const MODES = {
  classic: { label: 'Classic', undo: 3, shuffle: 2, flip: 2, clear: 1, hint: 3 },
  zen: { label: 'Zen', undo: 9, shuffle: 9, flip: 9, clear: 9, hint: 9 },
};
