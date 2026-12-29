export const FILM_WIDTH = 640;
export const FILM_HEIGHT = 448;
export const LOOP_SECONDS = 6;
export const MAX_DT = 0.05;

// Set a clip to null to preview edits to its procedural artwork in film.js.
export const REELS = [
  { name: 'Moon Jelly', clip: './assets/moon-jelly.mp4', dark: '#031623', mid: '#0a4353', light: '#60f6db', ink: [104, 255, 223], accent: [255, 146, 127] },
  { name: 'Violet Drift', clip: './assets/violet-drift.mp4', dark: '#100e29', mid: '#452661', light: '#cba5ff', ink: [201, 155, 255], accent: [76, 241, 239] },
  { name: 'Ember Tide', clip: './assets/ember-tide.mp4', dark: '#23101c', mid: '#682f3d', light: '#ffc485', ink: [255, 183, 109], accent: [255, 133, 199] },
];

export const MODES = {
  guided: { label: 'Guided' },
  blind: { label: 'No guide' },
  timed: { label: 'Time attack' },
};

export const LEVELS = [
  { title: 'First Light',      reel: 0, cols: 2, rows: 2, anchors: [0],    guide: .46, seconds: 35, seed: 53 },
  { title: 'Cross Current',   reel: 1, cols: 2, rows: 2, anchors: [],     guide: .38, seconds: 36, seed: 881 },
  { title: 'Into the Blue',   reel: 0, cols: 3, rows: 2, anchors: [2],    guide: .32, seconds: 47, seed: 317 },
  { title: 'Golden Wake',     reel: 2, cols: 3, rows: 2, anchors: [],     guide: .30, seconds: 48, seed: 733 },
  { title: 'Night Bloom',     reel: 1, cols: 3, rows: 3, anchors: [0, 4], guide: .27, seconds: 56, seed: 211 },
  { title: 'Open Water',      reel: 0, cols: 3, rows: 3, anchors: [],     guide: .24, seconds: 62, seed: 417 },
  { title: 'Warm Front',      reel: 2, cols: 4, rows: 3, anchors: [6],    guide: .22, seconds: 70, seed: 997 },
  { title: 'After Midnight', reel: 1, cols: 4, rows: 4, anchors: [5, 9], guide: .20, seconds: 85, seed: 831 },
  { title: 'Under Glass',    reel: 0, cols: 5, rows: 4, anchors: [7],    guide: .18, seconds: 100, seed: 713 },
  { title: 'Last Light',      reel: 2, cols: 5, rows: 5, anchors: [],     guide: .15, seconds: 120, seed: 367 },
];

export const COMBO_SECONDS = 4.5;
export const BASE_SCORE = 100;
export const STORAGE_SLOT = 'video-jigsaw-settings';
