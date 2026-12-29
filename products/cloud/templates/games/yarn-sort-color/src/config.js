export const WIDTH = 390;
export const HEIGHT = 760;
export const CAPACITY = 3;
export const STITCH_SCORE = 120;
export const PALETTE = {
  A: { name: 'Marigold', light: '#fff3ab', mid: '#efb541', dark: '#a85d26' },
  B: { name: 'Coral', light: '#ffb3a2', mid: '#e66b65', dark: '#a1314f' },
  C: { name: 'Sage', light: '#e2efa8', mid: '#90b767', dark: '#426546' },
  D: { name: 'Lilac', light: '#ebcfff', mid: '#ad87cd', dark: '#63478f' },
  E: { name: 'Lagoon', light: '#a8ece6', mid: '#54b0ab', dark: '#2a6a78' },
  F: { name: 'Oat', light: '#fff4db', mid: '#e6d0a4', dark: '#a27c79' },
  G: { name: 'Bluebell', light: '#c5deff', mid: '#6b98d7', dark: '#44568e' },
};

// Trays read from bottom to top. Dots leave the backing cloth visible.
export const LEVELS = [
  {
    name: 'Golden Hour', trays: ['ABB', 'BAA', 'CC', 'C', ''], budget: 12,
    art: ['....B....', '..B.A.B..', '...AAA...', '.BAAAAAB.', 'BAAAAAAAB', '...AAA...', '....A....', '...CCC...', '..CCCCC..'],
  },
  {
    name: 'Wild Bloom', trays: ['ABB', 'BCC', 'CAA', 'DD', 'D', ''], budget: 15,
    art: ['.D.....D.', '...BBB...', '..BABAB..', '.DBAAABD.', '..BABAB..', '...BBB...', '..C.C.C..', '...CCC...', '....C....'],
  },
  {
    name: 'First Light', trays: ['ACB', 'BAC', 'CBA', 'EAA', 'AEE', '', ''], budget: 22,
    art: ['....B....', '..B...B..', '...AAA...', '.BAAAAAB.', '..AAAAA..', 'CCCCCCCCC', '.EEEEEEE.', '...EEE...', '....E....'],
  },
  {
    name: 'Moon Garden', trays: ['DFD', 'ACF', 'DCA', 'CFA', '', ''], budget: 22,
    art: ['...FFF.A.', '..FFF....', '.FFF.....', '.FFF..A..', '.FFFF....', '..FFFFF..', '...DDD...', '.CDDDDDC.', 'CCCCCCCCC'],
  },
  {
    name: 'Lagoon', trays: ['EBE', 'GAB', 'CGA', 'ABC', 'CEG', '', ''], budget: 26,
    art: ['G.G...G.G', '...A.A...', '..AAAAA..', '.ABABA.B.', '..AAAAA..', 'EEEEEEEEE', '.EEEEEEE.', 'CCCCCCCCC', '...CCC...'],
  },
  {
    name: 'Jam Jar', trays: ['BFB', 'CAF', 'BBC', 'DFD', 'ADA', 'CBC', 'BCC', '', ''], budget: 32,
    art: ['..FFFFF..', '..DADAD..', '..AAAAA..', '.BBBBBBB.', '.BBBCBBB.', '.BBCCCBB.', '.BBBCBBB.', '.BBBBBBB.', '..DDDDD..'],
  },
  {
    name: 'Tide Pool', trays: ['EGB', 'BEC', 'CGD', 'DGE', 'GCB', 'DGG', '', ''], budget: 34,
    art: ['G...E...G', '.G.EEE.G.', '..EEEEE..', '.GEEDEEG.', '...DDD...', '..DDDDD..', '.BCCBCCB.', '...BBB...', '..CCCCC..'],
  },
  {
    name: 'Orchard', trays: ['BCA', 'AGF', 'DCB', 'BGA', 'FGC', 'FFC', 'CDD', 'CFF', '', ''], budget: 42,
    art: ['G..CCC..G', '..CCBCD..', '..CBBBC..', 'G..BBB..G', '...FDF...', '..AAAAA..', '..AFAFA..', '...AAA...', '...DDD...'],
  },
  {
    name: 'Lantern Walk', trays: ['ADE', 'DBB', 'EFG', 'GFA', 'FEG', 'BAB', 'AAB', 'DAB', '', ''], budget: 45,
    art: ['G.G...G.G', '.DDDDDDD.', '..BFBFB..', '..FAAAF..', '..FAAAB..', '..BFAFB..', '...BBB...', '..EEEEE..', '.EEEEEEE.'],
  },
  {
    name: 'The Night Loom', trays: ['GBE', 'ADF', 'DEG', 'FCA', 'BEA', 'CGD', 'BGC', 'BBF', 'GBG', '', ''], budget: 52,
    art: ['G.D.A.D.G', '.GDADADG.', 'G..FFF..G', '..FABAF..', '.EFAAAFE.', '..FABAF..', 'E..FFF..E', '.ECCBCCE.', 'CCCEEECCC'],
  },
];

export function trayBox(index, total) {
  const columns = total <= 6 ? 3 : 4;
  const row = Math.floor(index / columns);
  const count = Math.min(columns, total - row * columns);
  const width = columns === 3 ? 100 : 78;
  const gap = 8;
  return {
    x: (WIDTH - count * width - (count - 1) * gap) / 2 + (index % columns) * (width + gap),
    y: 511 + row * 58,
    width,
    height: 49,
  };
}
