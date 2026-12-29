export const VIEW = { width: 390, height: 694 };
export const RULES = {
  turns: 2,
  comboSeconds: 4,
  comboCap: 6,
  pointsPerTile: 50,
  maxStep: 0.05,
};

export const MODES = {
  cozy: { label: 'Cozy', description: 'No timer. Play at your own pace.' },
  rush: { label: 'Rush', description: 'Clear the board before time runs out.' },
};

export const PALETTE = {
  ink: '#254b3f',
  jade: '#277c5d',
  mint: '#a5e6b4',
  cream: '#fff8df',
  gold: '#f4bd57',
};

export const ICONS = [
  { id: 'cat', top: '#ffedd3', bottom: '#ffbb83', edge: '#ce8052', accent: '#ff9a53' },
  { id: 'berry', top: '#ffe9ed', bottom: '#ffa1b5', edge: '#c66a89', accent: '#eb547b' },
  { id: 'bee', top: '#fff7c7', bottom: '#fbd376', edge: '#c39a4b', accent: '#ffca46' },
  { id: 'pear', top: '#f3f9cd', bottom: '#b8db7a', edge: '#80a351', accent: '#82bf53' },
  { id: 'bunny', top: '#f5eaff', bottom: '#d6b9fa', edge: '#9f7ac4', accent: '#ae7ed5' },
  { id: 'clover', top: '#dff9e9', bottom: '#95e2ba', edge: '#61ac8f', accent: '#4ec78a' },
  { id: 'cloud', top: '#e6f7ff', bottom: '#a8dafa', edge: '#6ea6c7', accent: '#73bde8' },
  { id: 'peach', top: '#fff0db', bottom: '#ffb5a5', edge: '#c68173', accent: '#ff836f' },
];

// Each character is the stack depth at that spot. Dots leave corridors open.
export const LEVELS = [
  { name: 'Sunny Patch', seed: 12, kinds: 3, trios: 0, seconds: 40,
    rows: ['1111', '1111', '1111'] },
  { name: 'Blossom Bend', seed: 46, kinds: 4, trios: 0, seconds: 53,
    rows: ['.111.', '11111', '11111', '.111.'] },
  { name: 'Honey Steps', seed: 72, kinds: 4, trios: 0, seconds: 64,
    rows: ['11111', '11211', '11211', '11111'] },
  { name: 'Berry Trio', seed: 98, kinds: 5, trios: 4, seconds: 77,
    rows: ['.111.', '11211', '21.12', '11211', '.111.'] },
  { name: 'Clover Cross', seed: 33, kinds: 5, trios: 4, seconds: 93,
    rows: ['..11..', '.1221.', '112211', '112211', '.1221.', '..11..'] },
  { name: 'Peach Orchard', seed: 11, kinds: 6, trios: 6, seconds: 106,
    rows: ['111111', '122221', '12..21', '12..21', '122221', '111111'] },
  { name: 'Cloud Terrace', seed: 52, kinds: 7, trios: 6, seconds: 122,
    rows: ['111111', '12.121', '123321', '123321', '121.21', '111111'] },
  { name: 'Ribbon Garden', seed: 67, kinds: 7, trios: 8, seconds: 138,
    rows: ['.1111.', '122221', '21..12', '233332', '21..12', '122221', '.1111.'] },
  { name: 'Sky Picnic', seed: 77, kinds: 8, trios: 10, seconds: 146,
    rows: ['.1221.', '122221', '123321', '22..22', '123321', '122221', '.1221.'] },
  { name: 'Joy Jubilee', seed: 105, kinds: 8, trios: 12, seconds: 165,
    rows: ['112211', '123321', '232232', '33..33', '232232', '123321', '112211'] },
];
