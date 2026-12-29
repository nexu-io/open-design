export const SIZE = 6;
export const RULES = { minimum: 3, bloomAt: 6, points: 25, mossBonus: 40, fallTime: 0.26 };
export const FIELD = { width: 390, height: 390 * 16 / 9, x: 27, y: 226, cell: 56 };

export const RUNES = [
  { name: 'Leaf', light: '#cafb90', mid: '#64bc49', shade: '#225a37', ink: '#143a29' },
  { name: 'Dew', light: '#b8fcff', mid: '#4cbbd4', shade: '#235778', ink: '#123454' },
  { name: 'Petal', light: '#ffd1e0', mid: '#ec7eac', shade: '#853958', ink: '#572348' },
  { name: 'Sun', light: '#fff3b0', mid: '#e7b24d', shade: '#875026', ink: '#5a391f' },
  { name: 'Moon', light: '#e6d5ff', mid: '#a38ae9', shade: '#554488', ink: '#38265f' },
];

export const LEVELS = [
  { name: 'Fern Hollow', moves: 14, colors: 4, goals: { 0: 13, 1: 12 },
    rows: ['001223', '011223', '300112', '333010', '122001', '123311'] },
  { name: 'Petal Brook', moves: 13, colors: 4, goals: { 1: 18, 2: 18 },
    rows: ['112230', '102233', '300211', '330112', '021122', '002330'] },
  { name: 'Sunroot Glade', moves: 15, colors: 4, goals: { 0: 22, 3: 20 },
    rows: ['330122', '303122', '100033', '221103', '220301', '113300'] },
  { name: 'Mosslight Grove', moves: 14, colors: 4, goals: { 2: 24, moss: 6 },
    rows: ['223300', '213100', '221301', '033201', '001122', '311203'], moss: [7, 10, 12, 20, 27, 34] },
  { name: 'Mooncap Rise', moves: 23, colors: 5, goals: { 4: 19, 1: 16 },
    rows: ['441203', '411223', '030144', '032240', '333214', '104410'] },
  { name: 'Silver Canopy', moves: 17, colors: 5, goals: { 0: 19, 4: 18, moss: 8 },
    rows: ['400311', '440331', '120044', '122410', '204422', '303113'], moss: [6, 9, 11, 15, 19, 24, 29, 32] },
  { name: 'Emberwood', moves: 23, colors: 5, goals: { 2: 23, 3: 23, moss: 9 },
    rows: ['332024', '322411', '030211', '433442', '122230', '100334'], moss: [2, 4, 10, 12, 15, 21, 24, 26, 33] },
  { name: 'The Wishing Tree', moves: 22, colors: 5, goals: { 1: 25, 4: 24, moss: 11 },
    rows: ['441203', '411200', '131442', '331402', '440112', '020134'], moss: [1, 4, 6, 9, 12, 16, 21, 23, 26, 30, 34] },
];
