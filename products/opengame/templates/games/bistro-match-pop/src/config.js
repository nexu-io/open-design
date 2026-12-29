export const VIEW = { width: 432, height: 768 };
export const GRID = { size: 7, x: 36, y: 269, cell: 360 / 7 };

export const FOOD = [
  { code: 'C', name: 'Croissant', light: '#ffecc1', dark: '#f2ac47', rim: '#a85825' },
  { code: 'E', name: 'Espresso', light: '#f5e0c9', dark: '#c68b69', rim: '#784531' },
  { code: 'T', name: 'Berry Tart', light: '#ffdce1', dark: '#f18da0', rim: '#a43755' },
  { code: 'S', name: 'Sushi Roll', light: '#dcf1cf', dark: '#8ec592', rim: '#356852' },
  { code: 'B', name: 'Burger', light: '#ffe4bb', dark: '#f1a76d', rim: '#a44636' },
  { code: 'I', name: 'Ice Cream', light: '#e6ecff', dark: '#a5b5e7', rim: '#555e9d' },
];

export const BOOSTERS = {
  rocket: { name: 'Rocket Whisk', minimum: 5, light: '#d8f5eb', dark: '#65c5a2', rim: '#246751' },
  bomb: { name: 'Oven Bomb', minimum: 7, light: '#ffe0cb', dark: '#f68f68', rim: '#963a29' },
  rainbow: { name: 'Chef Rainbow', minimum: 9, light: '#f5deff', dark: '#c399e8', rim: '#6d419c' },
};

export const PALETTE = {
  ink: '#31271f', paper: '#fff3d8', gold: '#f3c76d', green: '#173d34',
  greenLight: '#2a5848', wood: '#693b28', red: '#a83832',
};

export const MODES = [
  { name: 'Classic', description: 'Full move budget', moveCost: 0 },
  { name: 'Rush', description: 'Four fewer moves per stage', moveCost: 4 },
];

export const RENOVATIONS = [
  { stars: 0, name: 'Original counter', color: '#895139' },
  { stars: 4, name: 'Brass service bell', color: '#bb8b51' },
  { stars: 10, name: 'Jade counter', color: '#437559' },
  { stars: 19, name: 'Rosewood counter', color: '#9a504c' },
  { stars: 28, name: 'Grand bistro', color: '#b58946' },
];

// C Croissant · E Espresso · T Berry Tart · S Sushi Roll · B Burger · I Ice Cream.
export const STAGES = [
  {
    name: 'Soft Opening', moves: 19, orders: { C: 12, E: 10, T: 9 },
    rows: ['CCCTEET', 'CCEETTT', 'TTCETEC', 'ETTECCE', 'ECCETTE', 'CEECTCC', 'EETCCET'],
  },
  {
    name: 'The Lunch Bell', moves: 20, orders: { B: 14, E: 12, C: 11 },
    rows: ['CCTEBBB', 'ECETBBE', 'BBCTEEC', 'BETCCCB', 'TTBBTEC', 'EECTBTT', 'BCCEEBC'],
  },
  {
    name: 'Berry Special', moves: 21, orders: { T: 20, I: 14, C: 11 },
    rows: ['ITTCEEB', 'ITTTCCB', 'CTTCTTI', 'EEICBII', 'ICCBBET', 'TBEIICC', 'BBEETIT'],
  },
  {
    name: 'Market Delivery', moves: 23, orders: { S: 17, B: 15, C: 14 },
    rows: ['SSCBCEE', 'SSSBBIC', 'SSCCBIC', 'ITCTBSS', 'CIITSET', 'BEEBBIT', 'BBSSCTT'],
  },
  {
    name: 'Espresso Hour', moves: 23, orders: { E: 21, I: 15, T: 15 },
    rows: ['EEETICI', 'EETTIIB', 'CTCBBIE', 'SSCCEEE', 'IBBSSCE', 'IEITSSC', 'BBEITTT'],
  },
  {
    name: 'Counter Seats', moves: 24, orders: { S: 17, B: 18, I: 16 },
    rows: ['BBCSSIT', 'BBSSEET', 'CBSEITT', 'EEIITCB', 'CTIICBB', 'SSBICCE', 'ISSTTEE'],
  },
  {
    name: 'Patio Service', moves: 25, orders: { C: 20, T: 17, S: 18 },
    rows: ['CCEECTT', 'CCSSTTT', 'CCTSBII', 'BESIBIC', 'BBEIICC', 'TSSEBEE', 'TISSBBC'],
  },
  {
    name: 'The Frozen Cart', moves: 25, orders: { I: 23, E: 18, B: 17 },
    rows: ['IITTBCS', 'IIITBCS', 'SEEBBST', 'SIEEBTI', 'CCSBTTI', 'TBSSCIE', 'CCBBSEE'],
  },
  {
    name: 'Chef’s Table', moves: 26, orders: { S: 22, C: 18, E: 19 },
    rows: ['SSCEETB', 'SSCEETB', 'ISECBBI', 'IEEEICT', 'BTSCCTT', 'BBSICSI', 'CTSIISI'],
  },
  {
    name: 'After Dinner', moves: 27, orders: { T: 23, I: 21, E: 20 },
    rows: ['ITTEECC', 'ITTTESB', 'IITTSSB', 'CBEITCE', 'CBIIECE', 'SSBBECI', 'SCBIITS'],
  },
  {
    name: 'Festival Night', moves: 28, orders: { B: 24, S: 22, T: 20 },
    rows: ['BBISSCE', 'BBSSTCE', 'TBSSTII', 'TIEETEI', 'TTCCESB', 'SICBBSB', 'SCIEETT'],
  },
  {
    name: 'Grand Reopening', moves: 30, orders: { C: 24, B: 25, I: 24 },
    rows: ['CCCIBBB', 'CCIIBBB', 'CSIIEBB', 'SSIIETE', 'TTSSCCE', 'ETCBSSI', 'EEBCTTI'],
  },
];
