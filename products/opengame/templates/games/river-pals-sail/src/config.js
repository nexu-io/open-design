export const PALETTE = {
  C: { name: 'Coral Fox', hull: 0xff6852, light: 0xffad7d, dark: 0x963b42, skin: 0xff9367, mark: 'triangle' },
  M: { name: 'Mint Frog', hull: 0x40c882, light: 0xa0e7a1, dark: 0x22765b, skin: 0x79df8a, mark: 'circle' },
  Y: { name: 'Honey Duck', hull: 0xffc344, light: 0xffe896, dark: 0xb17622, skin: 0xffd85f, mark: 'diamond' },
  B: { name: 'Blue Bunny', hull: 0x509af9, light: 0xb4dcff, dark: 0x355aa8, skin: 0x91c7ff, mark: 'square' },
  L: { name: 'Lilac Bear', hull: 0xac7df8, light: 0xe2c7ff, dark: 0x6b4cab, skin: 0xc59cfa, mark: 'star' },
};

export const SEATS = 2;
export const TIMING = { dock: 0.62, board: 0.34, sail: 0.7 };
export const REWARD = { passenger: 25, boat: 100, chain: 35 };
export const FIELD = { laneGap: 1.92, rowGap: 2.18, front: 1.68, berthGap: 2.22, berth: -2.73, queue: -5.85 };

// Each lane reads bow-first. Queue groups are for authoring only; every letter is a passenger.
export const LEVELS = [
  { name: 'First Crossing', berths: 2, lanes: ['CY', 'MC', 'YM'], queue: 'CC MM YY CC YY MM' },
  { name: 'Pebble Bend', berths: 2, lanes: ['CM', 'YB', 'MC', 'BY'], queue: 'YC YC BB MM BB CC YY MM' },
  { name: 'Reed Landing', berths: 2, lanes: ['YMC', 'BC', 'CY', 'MB'], queue: 'YB YB CM CM BC BC YM YM CC' },
  { name: 'Otter Quay', berths: 2, lanes: ['LYC', 'CB', 'MB', 'YM'], queue: 'LC LC YM YM CB CB BY BY MM' },
  { name: 'Ferry Festival', berths: 3, lanes: ['CMB', 'MYL', 'BL', 'YL'], queue: 'CMB CMB MYL MYL BYL BYL LL' },
  { name: 'Kingfisher Lock', berths: 2, lanes: ['CML', 'LBC', 'YBM', 'MY'], queue: 'CL CL MB MB YB YB CY CY ML ML MM' },
  { name: 'Willow Narrows', berths: 3, lanes: ['LBM', 'CYC', 'MBC', 'YLM'], queue: 'LCM LCM BMY BMY BCL BCL YMC YMC' },
  { name: 'Moonrise Pier', berths: 3, lanes: ['BYL', 'LCB', 'YMC', 'MBY', 'CL'], queue: 'BLY BLY CMB CMB YLB YLB CMC CMC YL YL' },
  { name: 'Lantern Current', berths: 2, lanes: ['CBY', 'LYM', 'MBC', 'YCL', 'BLM'], queue: 'CB CB LY LY MB MB YC YC BL BL YM YM CL CL MM' },
  { name: 'Grand Regatta', berths: 3, lanes: ['LYC', 'CMB', 'BYL', 'MCL', 'YBM'], queue: 'LCB LCB MYM MYM YCB YCB LCL LCL YBM YBM' },
];

export const passengers = level => [...level.queue.replaceAll(' ', '')];
export const laneX = (lane, count) => (lane - (count - 1) / 2) * FIELD.laneGap;
export const berthX = (slot, count) => (slot - (count - 1) / 2) * FIELD.berthGap;
