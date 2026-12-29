export const RULES = Object.freeze({
  flipTime: 0.26,
  matchTime: 0.36,
  missTime: 0.88,
  maxFrameTime: 0.05,
  pointsPerPair: 100,
  pointsPerCombo: 25,
  maximumComboBonus: 4,
});

export const LEVELS = [
  { name: 'First Light', pairs: 5, columns: 5, preview: 2.8, seconds: 65, palette: 0, offset: 0 },
  { name: 'Glass Garden', pairs: 6, columns: 6, preview: 2.5, seconds: 71, palette: 1, offset: 4 },
  { name: 'Tidal Vault', pairs: 7, columns: 5, preview: 2.25, seconds: 77, palette: 2, offset: 8 },
  { name: 'Rose Quarry', pairs: 8, columns: 6, preview: 2, seconds: 83, palette: 3, offset: 12 },
  { name: 'Jade Circuit', pairs: 9, columns: 6, preview: 1.8, seconds: 89, palette: 1, offset: 1 },
  { name: 'Gilded Haze', pairs: 10, columns: 7, preview: 1.6, seconds: 94, palette: 0, offset: 5 },
  { name: 'Violet Reef', pairs: 12, columns: 8, preview: 1.45, seconds: 100, palette: 2, offset: 9 },
  { name: 'Ruby Meridian', pairs: 13, columns: 7, preview: 1.3, seconds: 104, palette: 3, offset: 13 },
  { name: 'Afterglow', pairs: 15, columns: 8, preview: 1.1, seconds: 110, palette: 2, offset: 2 },
  { name: 'Crown Chamber', pairs: 16, columns: 8, preview: 0.95, seconds: 114, palette: 0, offset: 0 },
];

export const PALETTES = [
  { light: '#77f2d5', mid: '#267968', dark: '#102d36', glow: 'rgba(60,233,189,.24)' },
  { light: '#c8ef94', mid: '#517e54', dark: '#213530', glow: 'rgba(164,241,106,.24)' },
  { light: '#bac6ff', mid: '#5864a6', dark: '#252b52', glow: 'rgba(139,158,255,.24)' },
  { light: '#ffbace', mid: '#995575', dark: '#40273b', glow: 'rgba(255,137,172,.24)' },
];

export const GEMS = [
  ['Diamond', '#7affd8'], ['Sun', '#ffce6a'], ['Moon', '#b8ccff'], ['Star', '#ffabdf'],
  ['Leaf', '#b7f779'], ['Shield', '#ff906f'], ['Ring', '#86e9ff'], ['Spark', '#dabbff'],
  ['Heart', '#ff8da7'], ['Drop', '#78cfff'], ['Bolt', '#fff186'], ['Crown', '#ffb870'],
  ['Petal', '#eebaff'], ['Trident', '#9cf1ae'], ['Hourglass', '#f2a8ff'], ['Hexagon', '#86efd9'],
];
