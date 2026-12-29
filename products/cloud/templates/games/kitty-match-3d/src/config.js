export const TRIPLET = 3;
export const CHAIN_SECONDS = 4.5;
export const MATCH_POINTS = 300;
export const MAX_STREAK = 5;

export const PIECES = {
  A: { name: 'Honey kitten', coat: 0xf6a942, cream: 0xffe1a5, mark: 0xd87931, ears: 0xf98481, collar: 0x9c68c7 },
  B: { name: 'Berry kitten', coat: 0xf49cc0, cream: 0xffdeed, mark: 0xd66f9f, ears: 0xe8719c, collar: 0xbf4981 },
  C: { name: 'Cloud kitten', coat: 0xbca7f6, cream: 0xece0ff, mark: 0x8b71d0, ears: 0xf2a5cf, collar: 0x65c6c5 },
  D: { name: 'Mint fish', coat: 0x65d6c5, cream: 0xb7f6de, mark: 0x319e9d },
  E: { name: 'Peach yarn', coat: 0xfa887f, cream: 0xffc6a0, mark: 0xce546e },
  F: { name: 'Lemon bell', coat: 0xffca58, cream: 0xffed99, mark: 0xc98431 },
  G: { name: 'Mochi kitten', coat: 0x83cbe9, cream: 0xd7f7fb, mark: 0x438fc7, ears: 0xf6b2c0, collar: 0xefb544 },
  H: { name: 'Moon mouse', coat: 0x8f79da, cream: 0xd8c0fb, mark: 0x625399 }
};

// Each digit is a stack height. Each letter adds three pieces to the stage.
export const STAGES = [
  { name: 'Sunbeam Nook', rows: ['121', '121', '121'], groups: 'ABCD', capacity: 6, tone: '#f8c9a8' },
  { name: 'Yarn Basket', rows: ['1111', '2221', '1111'], groups: 'ABCED', capacity: 6, tone: '#f6b5cb' },
  { name: 'Window Seat', rows: ['1221', '2222', '1111'], groups: 'ACDBEF', capacity: 6, tone: '#ccd1fb' },
  { name: 'Tea for Tabbies', rows: ['1111', '2222', '2222', '1111'], groups: 'BAFDCEAG', capacity: 6, tone: '#f6c3ad' },
  { name: 'Cushion Fort', rows: ['11211', '22222', '12221', '11211'], groups: 'ACEBDGFCBA', capacity: 6, tone: '#cab9f4' },
  { name: 'Moonlit Shelf', rows: ['11111', '22322', '12221', '11211'], groups: 'HCEBDFAGHC', capacity: 5, tone: '#b9c5f1' },
  { name: 'Toy Box', rows: ['12221', '22322', '22322', '11211'], groups: 'DFHBAGECCDFA', capacity: 5, tone: '#afe4d7' },
  { name: 'Velvet Loft', rows: ['11111', '23332', '22322', '11221'], groups: 'CGEBHAFDBECG', capacity: 5, tone: '#e0b5ef' },
  { name: 'Purr Parade', rows: ['11111', '22322', '23332', '22322', '11111'], groups: 'GAEBHCDFAGHFCEB', capacity: 5, tone: '#ffc3c4' },
  { name: 'Dream Attic', rows: ['12221', '22322', '33333', '22322', '11211'], groups: 'HDFBCGEACHGBFEDAC', capacity: 5, tone: '#cbb5f5' },
];
