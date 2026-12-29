export const TRACK = {
  spacing: 3.15,
  laneSpacing: 1.04,
  steerLimit: 2.42,
  steeringResponse: 17,
  orbRadius: 0.34,
  bounceHeight: 1.2,
  centerRatio: 0.33,
};

export const MODES = {
  flow: { label: 'Flow', lives: 3, tempo: 1, width: 1 },
  precision: { label: 'Precision', lives: 1, tempo: 1.12, width: 0.83 },
};

const PALETTES = [
  { accent: '#5eeeff', secondary: '#b280ff', sky: '#10132a' },
  { accent: '#ff73cf', secondary: '#7b97ff', sky: '#25102b' },
  { accent: '#9bffc8', secondary: '#45bbff', sky: '#092324' },
  { accent: '#ffc46e', secondary: '#fa74b9', sky: '#261225' },
  { accent: '#b5a0ff', secondary: '#5cf6fa', sky: '#170f32' },
];

// Each position is a tile. Bars group the positions into four-beat phrases.
export const STAGES = [
  { name: 'First Light', bpm: 96, width: 1.65, root: 45, palette: 0, chart: '0 0 1 1 | 0 0 -1 -1 | 0 1 0 -1 | -1 0 1 0', melody: [0, 7, 12, 10, 7, 3, 5, 7] },
  { name: 'Glass Pulse', bpm: 102, width: 1.6, root: 48, palette: 1, chart: '0 1 1 0 | -1 -1 0 1 | 2 1 0 -1 | -2 -1 0 1 | 1 0 -1 0', melody: [0, 3, 7, 14, 12, 10, 7, 5] },
  { name: 'Night Drift', bpm: 108, width: 1.55, root: 43, palette: 2, chart: '0 -1 -2 -1 | 0 1 2 1 | 0 -1 0 1 | 2 2 1 0 | -1 -2 -1 0', melody: [0, 7, 3, 10, 5, 12, 7, 14] },
  { name: 'Prism Step', bpm: 114, width: 1.48, root: 46, palette: 4, chart: '0 1 0 2 | 1 0 -1 -2 | -1 1 0 -1 | 1 2 0 -2 | -1 0 2 1 | -1 1 0 0', melody: [0, 5, 7, 12, 15, 14, 10, 7] },
  { name: 'Solar Break', bpm: 120, width: 1.42, root: 41, palette: 3, chart: '0 2 1 -1 | -2 0 2 1 | -1 0 2 0 | -2 -1 1 2 | 0 -1 1 -1 | -2 0 2 0', melody: [0, 12, 7, 3, 10, 7, 15, 12] },
  { name: 'Afterimage', bpm: 126, width: 1.36, root: 45, palette: 1, chart: '0 -2 0 2 | 2 0 -2 0 | 1 -1 1 -1 | -2 0 2 0 | -1 1 -1 -2 | 0 2 -1 0 | 2 1 -1 0', melody: [0, 7, 14, 15, 12, 10, 5, 3] },
  { name: 'Low Orbit', bpm: 132, width: 1.3, root: 40, palette: 0, chart: '0 2 -1 -2 | 0 2 0 -2 | 1 2 -1 -2 | 0 1 -1 2 | 1 -2 0 2 | -1 1 -2 0 | -2 1 2 0', melody: [0, 3, 10, 12, 7, 14, 17, 15] },
  { name: 'Ultraviolet', bpm: 138, width: 1.25, root: 47, palette: 4, chart: '0 -2 1 -1 | 2 -2 0 2 | -1 1 -2 -1 | 2 0 -2 2 | 0 -1 2 -1 | -2 1 -1 2 | -2 1 0 2 | -1 1 -2 0', melody: [0, 10, 7, 14, 12, 19, 17, 14] },
  { name: 'Gravity Rush', bpm: 144, width: 1.18, root: 42, palette: 2, chart: '0 2 -2 1 | -1 2 -2 0 | 2 1 -2 2 | -1 -2 1 -1 | 2 -1 2 -2 | 0 2 -2 1 | -2 2 0 -2 | 2 -1 1 0', melody: [0, 12, 15, 7, 10, 19, 14, 17] },
  { name: 'Final Frequency', bpm: 150, width: 1.12, root: 44, palette: 3, chart: '0 -2 2 -1 | 2 -2 2 0 | -2 1 -2 2 | -1 2 -2 1 | -2 2 -1 2 | -2 0 2 -2 | 1 -2 1 -2 | 2 -2 2 -2 | 0 2 -2 0', melody: [0, 7, 15, 19, 17, 14, 22, 24] },
].map((stage) => ({
  ...stage,
  colors: PALETTES[stage.palette],
  lanes: stage.chart.split(/[ |]+/).map(Number),
}));

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
