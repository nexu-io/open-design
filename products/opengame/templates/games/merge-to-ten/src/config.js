export const RULES = {
  comboSeconds: 2.6,
  maxCombo: 5,
  maxFrameSeconds: 0.05,
  mergeSeconds: 0.38,
};

// Each palette gives the tile face a highlight, body and baked edge.
export const PALETTES = [
  null,
  ['#fff6d9', '#f6cc83', '#bb7542'],
  ['#f9ffcf', '#bcd872', '#64863e'],
  ['#ffead6', '#faa183', '#bd5959'],
  ['#e7fffc', '#83d9ce', '#389392'],
  ['#f7e8ff', '#c7a3e9', '#7b56ab'],
  ['#fff2f5', '#f5a9ca', '#a34c7e'],
  ['#e8f4ff', '#91b8fb', '#496dbb'],
  ['#ffe8ca', '#ffad59', '#b86132'],
  ['#eee1ff', '#ae8bf4', '#6345a0'],
  ['#fff8c6', '#ffc04f', '#b87527'],
];

// Read rows from top to bottom. A dot is an empty pocket. Feed is in arrival order.
export const LEVELS = [
  { name: 'First Batch', goal: 4, moves: 6, rows: ['....', '.22.', '1231', '1123'], feed: '' },
  { name: 'Honeycomb', goal: 5, moves: 7, rows: ['....', '.243', '3223', '1133'], feed: '122' },
  { name: 'Mint Condition', goal: 6, moves: 8, rows: ['..42', '2314', '3153', '1122'], feed: '1324' },
  { name: 'Peach Fizz', goal: 7, moves: 9, rows: ['.....', '.233.', '51642', '36523', '13624'], feed: '21354' },
  { name: 'Berry Fold', goal: 8, moves: 10, rows: ['..3..', '24422', '21135', '57442', '13765'], feed: '123465' },
  { name: 'Sugar Spiral', goal: 9, moves: 11, rows: ['.422.', '74253', '67554', '76435', '81224'], feed: '2134576' },
  { name: 'Golden Hour', goal: 10, moves: 12, rows: ['..4..', '92538', '63847', '58365', '85539'], feed: '23246785' },
  { name: 'Sugar Rush', goal: 10, moves: 12, rows: ['..3..', '42652', '63827', '58465', '27338'], feed: '23246785' },
  { name: 'Double Glaze', goal: 10, moves: 12, rows: ['..324', '26354', '48476', '38752', '95623'], feed: '21436578' },
  { name: 'The Grand Ten', goal: 10, moves: 11, rows: ['..4...', '325243', '467534', '783638', '856795', '932862'], feed: '23542768' },
];
