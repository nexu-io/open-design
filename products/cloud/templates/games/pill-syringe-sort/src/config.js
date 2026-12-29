// Syringe contents read from bottom to top. Each color appears four times.
export const RULES = Object.freeze({
  capacity: 4,
  sealBonus: 100,
  comboBonus: 50,
  comboWindow: 3,
  transferTime: 0.42,
  maxFrameStep: 0.04,
});

export const PALETTE = [
  { name: 'Guava', light: '#ffb5cd', mid: '#f04e85', dark: '#a82053' },
  { name: 'Lagoon', light: '#9af6eb', mid: '#29bca9', dark: '#087b79' },
  { name: 'Grape', light: '#d5c0ff', mid: '#9866f0', dark: '#5a38ad' },
  { name: 'Tangerine', light: '#ffdb92', mid: '#f9a14b', dark: '#b45026' },
  { name: 'Blueberry', light: '#afd8ff', mid: '#5594f0', dark: '#2b54aa' },
  { name: 'Lime', light: '#e1f5a2', mid: '#a3ca49', dark: '#5a791e' },
  { name: 'Cherry', light: '#ffc2ad', mid: '#eb695e', dark: '#a72d39' },
  { name: 'Lemon', light: '#fff5a8', mid: '#e4c356', dark: '#96701f' },
];

export const LEVELS = [
  { name: 'First Dose', layout: ['ABBA', 'BAAB', 'CCCC', '', ''] },
  { name: 'Triple Blend', layout: ['ABCA', 'BCAB', 'CABC', '', ''] },
  { name: 'Citrus Trial', layout: ['ABAC', 'BBDD', 'CDAC', 'DABC', '', ''] },
  { name: 'Reaction Test', layout: ['ABAC', 'BDDB', 'CDBA', 'DCAC', '', ''] },
  { name: 'Blue Batch', layout: ['ADDC', 'ECCB', 'ACAB', 'DBBE', 'DEAE', '', ''] },
  { name: 'Cross Mix', layout: ['DABC', 'ADEC', 'BDCD', 'ACEB', 'BEAE', '', ''] },
  { name: 'Lime Shift', layout: ['FCAC', 'CABE', 'DDAD', 'EACE', 'BFDB', 'EFBF', '', ''] },
  { name: 'Triple Check', layout: ['FBEA', 'DEDB', 'ABAD', 'FCFC', 'ECFD', 'EACB', '', ''] },
  { name: 'After Hours', layout: ['GFBE', 'BAGA', 'EFCA', 'CDEB', 'CFAF', 'CBDG', 'EDGD', '', ''] },
  { name: 'Final Formula', layout: ['CACA', 'GBEC', 'GBEA', 'HFGH', 'CDBF', 'AEGD', 'FHBD', 'DEHF', '', ''] },
];
