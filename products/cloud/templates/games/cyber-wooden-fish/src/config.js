export const STAGES = [
  { name: 'First Light', goal: 8, window: 1.60 },
  { name: 'Still Water', goal: 12, window: 1.48 },
  { name: 'Jade Garden', goal: 17, window: 1.36 },
  { name: 'Paper Lanterns', goal: 23, window: 1.24 },
  { name: 'Night Crossing', goal: 30, window: 1.12 },
  { name: 'Silent Bell', goal: 37, window: 1.00 },
  { name: 'Lotus Gate', goal: 45, window: 0.88 },
  { name: 'Moon Temple', goal: 54, window: 0.78 },
  { name: 'Clear Sky', goal: 64, window: 0.68 },
  { name: 'The Quiet Beyond', goal: 75, window: 0.58 },
];

export const SKINS = {
  jade: { label: 'Jade', edge: '#061816', low: '#10352e', mid: '#2d6e5d', high: '#9ccbb0', glint: '#d8ffdc', inlay: '#c5a965', light: '101, 216, 177' },
  ember: { label: 'Ember', edge: '#240e12', low: '#512523', mid: '#a64b36', high: '#eca276', glint: '#ffe9bd', inlay: '#efc27d', light: '255, 143, 99' },
  violet: { label: 'Amethyst', edge: '#141026', low: '#35305c', mid: '#655597', high: '#afa5df', glint: '#f6dcff', inlay: '#edd2ac', light: '186, 160, 255' },
};

export const TONES = {
  wood: { label: 'Rosewood', pitch: 335, modes: [[1, 0.63, 0.21], [1.52, 0.23, 0.095], [2.32, 0.11, 0.048], [3.58, 0.045, 0.029]], air: 0.14 },
  bamboo: { label: 'Bamboo', pitch: 475, modes: [[1, 0.52, 0.15], [2.05, 0.23, 0.085], [3.09, 0.14, 0.050], [4.26, 0.055, 0.025]], air: 0.21 },
  bowl: { label: 'Singing bowl', pitch: 264, modes: [[1, 0.52, 0.74], [2.72, 0.18, 0.40], [4.12, 0.075, 0.24], [5.38, 0.034, 0.17]], air: 0.035 },
};

export const DEFAULTS = { skin: 'jade', tone: 'wood', popup: 'Merit', muted: false };
export const AUTO_INTERVAL = 1.15;
export const POPUP_LENGTH = 18;
export const MAX_STEP = 0.05;
