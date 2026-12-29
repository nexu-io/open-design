export const WIDTH = 440;
export const HEIGHT = 782;
export const DIRECTIONS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const COMBO_WINDOW = 3.4;
export const MAX_FRAME = 0.05;
export const STORAGE_SLOT = 'fruit-link-match.best.v2';

export const FRUITS = [
  { name: 'Strawberry', light: '#ff9381', mid: '#ef4359', dark: '#a5163a', juice: '#ff687b', tile: '#ffe0d8' },
  { name: 'Lemon', light: '#fff6a1', mid: '#ffce39', dark: '#d78019', juice: '#f4c52f', tile: '#fff0bc' },
  { name: 'Kiwi', light: '#e4f882', mid: '#9dc541', dark: '#487928', juice: '#afd85b', tile: '#e7efb8' },
  { name: 'Blueberry', light: '#aabafa', mid: '#6879ce', dark: '#37346e', juice: '#a7a8fc', tile: '#e5e4ff' },
  { name: 'Orange', light: '#ffdc83', mid: '#ff9b3f', dark: '#c55521', juice: '#ffa550', tile: '#ffdec0' },
  { name: 'Dragon Fruit', light: '#ffb4e8', mid: '#eb58a9', dark: '#9a276c', juice: '#fa84ca', tile: '#fbd6ee' },
];

export const STAGES = [
  { name: 'First Pick', note: 'Three fruits · a gentle start', seconds: 65, kinds: 3, hints: 3, rows: ['####', '####', '####', '####'] },
  { name: 'Lemon Grove', note: 'A wider board with open lanes', seconds: 72, kinds: 3, hints: 3, rows: ['.####.', '######', '######', '.####.'] },
  { name: 'Berry Basket', note: 'Blueberries join the basket', seconds: 80, kinds: 4, hints: 3, rows: ['######', '######', '######', '######', '######'] },
  { name: 'Kiwi Cross', note: 'Use the pockets around the cross', seconds: 83, kinds: 4, hints: 2, rows: ['..##..', '.####.', '######', '######', '.####.', '..##..'] },
  { name: 'Orange Rows', note: 'Five fruits and longer routes', seconds: 95, kinds: 5, hints: 2, rows: ['######', '######', '######', '######', '######', '######'] },
  { name: 'Orchard Gate', note: 'A courtyard opens up new routes', seconds: 92, kinds: 5, hints: 2, rows: ['######', '######', '##..##', '##..##', '##..##', '######', '######'] },
  { name: 'Dragon Patch', note: 'All six fruits are in season', seconds: 100, kinds: 6, hints: 2, rows: ['.####.', '######', '######', '######', '######', '######', '.####.'] },
  { name: 'Twin Groves', note: 'Look for links across the divide', seconds: 93, kinds: 6, hints: 1, rows: ['###.###', '###.###', '#######', '.#####.', '#######', '###.###', '#######'] },
  { name: 'Wild Orchard', note: 'A packed board and one hint', seconds: 95, kinds: 6, hints: 1, rows: ['#######', '#######', '#######', '#######', '#######', '#######', '######.'] },
  { name: 'Golden Harvest', note: 'The biggest board against the clock', seconds: 100, kinds: 6, hints: 1, rows: ['########', '########', '########', '########', '########', '########', '########', '########'] },
];
