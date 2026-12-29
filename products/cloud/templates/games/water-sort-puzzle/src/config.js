export const CAPACITY = 4;
export const STEP_LIMIT = 0.05;
export const POUR = { approach: 0.23, transfer: 0.48, perLayer: 0.085, settle: 0.24 };
export const POINTS = { layer: 25, pure: 100, combo: 40, stage: 250 };

// Each color carries a darker edge, body, and highlight for the liquid shader.
export const PALETTE = [
  { name: 'Orchid', dark: '#6226b0', body: '#a55af0', light: '#efd1ff', tone: 523.25 },
  { name: 'Mint', dark: '#008973', body: '#19cfa5', light: '#b9ffe1', tone: 659.25 },
  { name: 'Tangerine', dark: '#b44613', body: '#fa863d', light: '#ffdaa1', tone: 783.99 },
  { name: 'Azure', dark: '#1452b7', body: '#348df5', light: '#b7e8ff', tone: 587.33 },
  { name: 'Rose', dark: '#a92362', body: '#f35a9a', light: '#ffd0e7', tone: 698.46 },
  { name: 'Lemon', dark: '#987208', body: '#ebc32a', light: '#fff1a5', tone: 880 },
  { name: 'Garnet', dark: '#a0162e', body: '#ee3e54', light: '#ffb5b2', tone: 466.16 },
  { name: 'Jade', dark: '#386a1a', body: '#75b83e', light: '#d9f6a8', tone: 739.99 },
  { name: 'Indigo', dark: '#343797', body: '#6a69ed', light: '#c3caff', tone: 622.25 },
  { name: 'Lagoon', dark: '#08728a', body: '#2bb8d0', light: '#b7f8ff', tone: 932.33 },
];

// Digits are palette indices, read from the bottom of each vial to its lip.
export const LEVELS = [
  { name: 'First Blend', grade: 'Warm-up', tubes: ['0011', '1100', '2222', '', ''] },
  { name: 'Crossfade', grade: 'Warm-up', tubes: ['0120', '1201', '2012', '', ''] },
  { name: 'Prism Shift', grade: 'Easy', tubes: ['0123', '1302', '2031', '3210', '', ''] },
  { name: 'Soft Spectrum', grade: 'Easy', tubes: ['0123', '4302', '2041', '3214', '1430', '', ''] },
  { name: 'Glass Garden', grade: 'Medium', tubes: ['0153', '4324', '2005', '3251', '1430', '5142', '', ''] },
  { name: 'Neon Bloom', grade: 'Medium', tubes: ['6103', '4264', '3065', '3251', '1430', '5642', '2510', '', ''] },
  { name: 'Afterglow', grade: 'Hard', tubes: ['6703', '4267', '3065', '3251', '1430', '5642', '2510', '7417', '', ''] },
  { name: 'Chromatic Loop', grade: 'Hard', tubes: ['6703', '4867', '3065', '8251', '1430', '5642', '2510', '7487', '8213', '', ''] },
  { name: 'Deep Violet', grade: 'Expert', tubes: ['6709', '4867', '3065', '8251', '9430', '5642', '2510', '7487', '8913', '2913', '', ''] },
  { name: 'Full Spectrum', grade: 'Expert', tubes: ['6790', '4887', '9065', '8251', '9430', '5662', '2510', '7437', '8913', '2413', '', ''] },
];

export const PROTOCOL_PHASES = {
  title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss',
};
