export const CAPACITY = 4;
export const POUR_TIME = 0.80;
export const MAX_DT = 0.05;
export const POINTS = { pour: 15, bottle: 100, combo: 45, finish: 200 };

// Liquid shades run from the luminous surface to the base of each flask.
export const PALETTE = {
  P: { name: 'Plum', light: '#e2c1ff', body: '#a961ed', dark: '#6025b2', mark: 'dot' },
  R: { name: 'Ruby', light: '#ffc0d0', body: '#ef6189', dark: '#b82359', mark: 'ring' },
  A: { name: 'Amber', light: '#ffec9b', body: '#f9ad44', dark: '#cb681b', mark: 'diamond' },
  T: { name: 'Mint', light: '#b0f7e0', body: '#4dcea6', dark: '#118673', mark: 'dash' },
  B: { name: 'Azure', light: '#abe8ff', body: '#53b0f4', dark: '#2465bc', mark: 'cross' },
  N: { name: 'Indigo', light: '#c1caff', body: '#7786ea', dark: '#4144a8', mark: 'waves' },
  L: { name: 'Lime', light: '#ecfb9e', body: '#b5cf47', dark: '#647c20', mark: 'leaf' },
  C: { name: 'Coral', light: '#ffcfb0', body: '#f78161', dark: '#b64433', mark: 'triangle' }
};

// Read each flask from bottom to top. An empty string is an empty flask.
export const LEVELS = [
  { name: 'First Drop', bottles: ['PPRR', 'RRPP', '', ''] },
  { name: 'Rose & Honey', bottles: ['PRRA', 'AAPR', 'RPPA', '', ''] },
  { name: 'Mint Condition', bottles: ['TRPR', 'PATR', 'ATAP', 'RPTA', '', ''] },
  { name: 'Blue Hour', bottles: ['PBRT', 'RATB', 'TBAP', 'BPRA', 'ATPR', '', ''] },
  { name: 'Split Spectrum', bottles: ['ABNP', 'RPBT', 'TANR', 'NPTA', 'BARB', 'TRPN', '', ''] },
  { name: 'Indigo Ink', bottles: ['NRPA', 'TNBA', 'PBRN', 'ARTP', 'BNPT', 'RABT', '', ''] },
  { name: 'Citrus Shift', bottles: ['LRBT', 'PALT', 'NTRB', 'BLAN', 'RPNL', 'ABTP', 'NPAR', '', ''] },
  { name: 'Prism Garden', bottles: ['TANL', 'PBRN', 'BLTR', 'NRAP', 'ATLB', 'LPNB', 'RPTA', '', ''] },
  { name: 'Coral Current', bottles: ['CRNL', 'TAAP', 'PBLT', 'NCTR', 'RLBR', 'BPNC', 'LANT', 'PCAB', '', ''] },
  { name: 'The Chromatic', bottles: ['LCRP', 'RABT', 'TPNB', 'BCAL', 'NPCR', 'ACTN', 'RBLT', 'PLNA', '', ''] }
];
