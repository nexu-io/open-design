export const VIEW = { width: 390, height: 760 };
export const TABLE = { x: 15, y: 174, width: 360, height: 374 };
export const TRAY = { x: 22, y: 568, width: 346, height: 81 };
export const RULES = { match: 3, capacity: 7, matchScore: 300, hints: 3, undos: 3 };
export const PALETTE = {
  ink: '#092824', jade: '#17544a', lightJade: '#368674',
  gold: '#e7be79', cream: '#fff1d0',
  vermilion: '#a33237', blue: '#235d82', leaf: '#24725b', plum: '#6c477a',
};

export const FACES = [
  ['Plum blossom', 'flower', PALETTE.vermilion],
  ['Three bamboo', 'bamboo', PALETTE.leaf],
  ['Four circles', 'dots', PALETTE.blue],
  ['Red dragon', 'dragon', PALETTE.vermilion],
  ['Moon gate', 'moon', PALETTE.plum],
  ['Double hill', 'hill', PALETTE.leaf],
  ['Five circles', 'five', PALETTE.vermilion],
  ['East wind', 'wind', PALETTE.blue],
  ['Lotus', 'lotus', PALETTE.plum],
];

// Each x is a tile. Successive layers are centered on the same table.
export const LEVELS = [
  { name: 'First Pour', kinds: 3, layers: [['xxxxxx', 'xxxxxx', 'xxxxxx']] },
  { name: 'Bamboo Room', kinds: 4, layers: [['xxxxx', 'xxxxx', 'xxxxx', 'xxxxx', 'xxxxx'], ['.xx.']] },
  { name: 'Plum Terrace', kinds: 5, layers: [['.xxxx.', 'xxxxxx', 'xxxxxx', '.xxxx.'], ['x.x.x', 'xxxxx', 'x.x.x'], ['xx']] },
  { name: 'Quiet Courtyard', kinds: 5, layers: [['xxxxxx', 'xx..xx', 'xx..xx', 'xxxxxx'], ['xx.xx', 'xx.xx', 'xx.xx'], ['x.x', 'x.x']] },
  { name: 'Moon Gate', kinds: 6, layers: [['.xxxx.', 'xxxxxx', 'xx..xx', 'xxxxxx', '.xxxx.'], ['.xxx.', 'xx.xx', '.xxx.'], ['xxxxx']] },
  { name: 'Porcelain Hall', kinds: 6, layers: [['xx.xx.xx', 'xxxxxxxx', '.xxxxxx.', 'xxxxxxxx', 'xx.xx.xx'], ['x.....x', 'x.x.x.x', 'x.....x'], ['x.x.x']] },
  { name: 'Jade Garden', kinds: 7, layers: [['.xxxxx.', 'xxxxxxx', 'xxxxxxx', 'xxxxxxx', '.xxxxx.'], ['x.x.x.x', 'xxxxxxx', 'x.x.x.x'], ['.x.', 'xxx', '.x.']] },
  { name: 'Golden Pavilion', kinds: 7, layers: [['xxxxxxxx', 'xx....xx', 'xxxxxxxx', 'xx....xx', 'xxxxxxxx'], ['.xxxxx.', 'xx.x.xx', '.xxxxx.'], ['x...x', '..x..', 'x...x'], ['xx']] },
  { name: 'Evening Lanterns', kinds: 8, layers: [['.xxxxxx.', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', '.xxxxxx.'], ['x.xx.xx', 'xxxxxxx', 'xx.xx.x'], ['.xxx.', 'xxxxx', '.xxx.'], ['x.x']] },
  { name: 'Imperial Tea Room', kinds: 9, layers: [['.xxxxxx.', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', '.xxxxxx.'], ['x.x.x.x', 'xxxxxxx', 'x.x.x.x', 'xxxxxxx', 'x.x.x.x'], ['.xxx.', 'xxxxx', '.xxx.'], ['x.x', '.x.', 'x.x'], ['x']] },
];
